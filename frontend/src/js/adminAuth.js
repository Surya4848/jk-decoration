function csrfHeaders() {
  const csrfCookie = document.cookie
    .split(";")
    .map((cookie) => cookie.trim())
    .find((cookie) => cookie.startsWith("smd_csrf="));
  return csrfCookie ? { "X-CSRF-Token": csrfCookie.slice("smd_csrf=".length) } : {};
}

async function authRequest(path, { method = "GET", body } = {}) {
  const response = await fetch(path, {
    method,
    credentials: "same-origin",
    cache: "no-store",
    headers: { ...(body === undefined ? {} : { "Content-Type": "application/json" }), ...csrfHeaders() },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || `Request failed (${response.status}).`);
  return data;
}

function showAuthError(message) {
  const error = document.getElementById("adm-auth-error");
  error.textContent = message;
  error.hidden = false;
}

function clearAuthError() {
  const error = document.getElementById("adm-auth-error");
  error.textContent = "";
  error.hidden = true;
}

export async function initializeAdminAuth(onAuthenticated) {
  const gate = document.getElementById("adm-auth-gate");
  const app = document.getElementById("adm-app");
  const loginForm = document.getElementById("adm-login-form");
  const forgotPasswordButton = document.getElementById("adm-forgot-password");
  const resetRequestForm = document.getElementById("adm-reset-request-form");
  const resetPasswordForm = document.getElementById("adm-reset-password-form");
  const title = document.getElementById("adm-auth-title");
  const description = document.getElementById("adm-auth-description");

  gate.hidden = false;
  app.hidden = true;

  async function enterAdmin(profile) {
    clearAuthError();
    await onAuthenticated(profile);
    gate.hidden = true;
    app.hidden = false;
  }

  forgotPasswordButton.addEventListener("click", () => {
    clearAuthError();
    title.textContent = "Reset admin password";
    description.textContent = "Enter your admin email to request a reset link.";
    loginForm.hidden = true;
    forgotPasswordButton.hidden = true;
    resetRequestForm.hidden = false;
    document.getElementById("adm-reset-email").focus();
  });

  document.getElementById("adm-reset-cancel").addEventListener("click", () => {
    clearAuthError();
    title.textContent = "Admin sign in";
    description.textContent = "Sign in with your admin email and password.";
    resetRequestForm.hidden = true;
    loginForm.hidden = false;
    forgotPasswordButton.hidden = false;
    document.getElementById("adm-login-email").focus();
  });

  resetRequestForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    clearAuthError();
    const submit = resetRequestForm.querySelector('button[type="submit"]');
    submit.disabled = true;
    try {
      const { message } = await authRequest("/api/auth/password-reset", {
        method: "POST",
        body: { email: document.getElementById("adm-reset-email").value },
      });
      resetRequestForm.hidden = true;
      title.textContent = "Check your email";
      description.textContent = message;
    } catch (error) {
      showAuthError(error.message);
    } finally {
      submit.disabled = false;
    }
  });

  resetPasswordForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    clearAuthError();
    const password = document.getElementById("adm-reset-password").value;
    if (password !== document.getElementById("adm-reset-confirm").value) {
      showAuthError("The passwords do not match.");
      return;
    }
    const submit = resetPasswordForm.querySelector('button[type="submit"]');
    submit.disabled = true;
    try {
      const { message } = await authRequest("/api/auth/password-reset/confirm", {
        method: "POST",
        body: {
          token: document.getElementById("adm-reset-token").value,
          password,
        },
      });
      resetPasswordForm.reset();
      resetPasswordForm.hidden = true;
      loginForm.hidden = false;
      forgotPasswordButton.hidden = false;
      title.textContent = "Admin sign in";
      description.textContent = message;
    } catch (error) {
      showAuthError(error.message);
    } finally {
      submit.disabled = false;
    }
  });

  loginForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    clearAuthError();
    const submit = loginForm.querySelector('button[type="submit"]');
    submit.disabled = true;
    try {
      const { profile } = await authRequest("/api/auth/login", {
        method: "POST",
        body: {
          email: document.getElementById("adm-login-email").value,
          password: document.getElementById("adm-login-password").value,
        },
      });
      await enterAdmin(profile);
    } catch (error) {
      showAuthError(error.message);
    } finally {
      submit.disabled = false;
    }
  });

  try {
    const settings = await authRequest("/api/settings");
    const brand = settings.brandName || "Jk.orchid";
    const fullBrand = settings.brandTag ? `${brand} ${settings.brandTag}` : brand;
    document.querySelector(".adm-auth-logo").textContent = fullBrand;
    document.title = `Admin Panel – ${fullBrand}`;

    const status = await authRequest("/api/auth/status");
    if (status.authenticated && status.profile) {
      await enterAdmin(status.profile);
      return;
    }
    if (status.configured) {
      title.textContent = "Admin sign in";
      description.textContent = "Sign in with your admin email and password.";
      loginForm.hidden = false;
      forgotPasswordButton.hidden = false;
      const resetToken = new URLSearchParams(location.search).get("resetToken");
      if (resetToken) {
        document.getElementById("adm-reset-token").value = resetToken;
        history.replaceState(null, "", location.pathname);
        resetPasswordForm.hidden = false;
        loginForm.hidden = true;
        forgotPasswordButton.hidden = true;
        title.textContent = "Choose a new password";
        description.textContent = "Reset links expire after 15 minutes.";
        document.getElementById("adm-reset-password").focus();
        return;
      }
      document.getElementById("adm-login-email").focus();
      return;
    }

    title.textContent = "Admin sign in";
    description.textContent = "No admin account is configured yet. Ask the server administrator to configure an account before signing in.";
    loginForm.hidden = false;
    forgotPasswordButton.hidden = true;
    document.getElementById("adm-login-email").focus();
  } catch (error) {
    title.textContent = "Admin service unavailable";
    description.textContent = "The admin API could not be reached. Start the backend and try again.";
    showAuthError(error.message);
  }
}

export function updateAdminProfile(profileData) {
  return authRequest("/api/auth/profile", {
    method: "PUT",
    body: profileData,
  });
}

export function logoutAdmin() {
  return authRequest("/api/auth/logout", { method: "POST" });
}
