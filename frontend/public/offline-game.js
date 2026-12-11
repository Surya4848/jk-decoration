const canvas = document.getElementById("gc");
const context = canvas?.getContext("2d");
const retryButton = document.getElementById("re");

retryButton?.addEventListener("click", () => location.reload());
if (!canvas || !context) {
  throw new Error("The offline game canvas is unavailable.");
}

const objects = [
  { emoji: "🌼", points: 1, weight: 5 },
  { emoji: "🌹", points: 2, weight: 3 },
  { emoji: "🎈", points: 3, weight: 2 },
  { emoji: "🪔", points: 5, weight: 1 },
  { emoji: "✂️", points: 0, weight: 2, dangerous: true },
];
const game = { running: false, over: false, basketX: 200, falling: [], score: 0, lives: 3, spawnIn: 0, lastTime: 0, best: 0, direction: 0 };

try {
  game.best = Number(localStorage.getItem("decorBest")) || 0;
} catch (error) {
  console.warn("Could not read the saved offline game score.", error);
}

function chooseObject() {
  const totalWeight = objects.reduce((sum, item) => sum + item.weight, 0);
  let choice = Math.random() * totalWeight;
  for (const item of objects) {
    choice -= item.weight;
    if (choice <= 0) return item;
  }
  return objects[0];
}

function startGame() {
  game.running = true;
  game.over = false;
  game.falling = [];
  game.score = 0;
  game.lives = 3;
  game.spawnIn = 0;
  game.lastTime = performance.now();
}

function endGame() {
  game.running = false;
  game.over = true;
  if (game.score > game.best) {
    game.best = game.score;
    try {
      localStorage.setItem("decorBest", String(game.best));
    } catch (error) {
      console.warn("Could not save the offline game score.", error);
    }
  }
}

function drawText(text, x, y, size, color = "#c9972b") {
  context.font = `${size}px Georgia, serif`;
  context.fillStyle = color;
  context.textAlign = "center";
  context.fillText(text, x, y);
}

function drawGame() {
  context.clearRect(0, 0, 400, 300);
  context.fillStyle = getComputedStyle(document.documentElement).getPropertyValue("--floor") || "#e6cf9a";
  context.fillRect(0, 270, 400, 30);
  game.falling.forEach((item) => {
    context.font = "28px serif";
    context.textAlign = "center";
    context.fillText(item.object.emoji, item.x, item.y);
  });
  context.font = "44px serif";
  context.textAlign = "center";
  context.fillText("🧺", game.basketX, 282);
  drawText(`Score ${game.score}`, 60, 24, 16);
  drawText(`Best ${game.best}`, 200, 24, 14, "#8a7350");
  drawText("❤️".repeat(Math.max(0, game.lives)), 345, 26, 16);

  if (!game.running) {
    context.fillStyle = "rgba(0,0,0,.45)";
    context.fillRect(0, 0, 400, 300);
    if (game.over) {
      const message = game.score >= 40 ? "Royal mandap! 👑" : game.score >= 20 ? "Beautiful decor! 🎊" : "Good start, try again!";
      drawText(`Game over · ${game.score}`, 200, 120, 26, "#fff");
      drawText(message, 200, 152, 18, "#ffd45e");
    } else {
      drawText("Decorate the Mandap", 200, 125, 26, "#fff");
      drawText("Catch flowers, balloons and diyas", 200, 152, 15, "#ffd45e");
    }
    drawText(`Tap to ${game.over ? "play again" : "start"}`, 200, 195, 16, "#fff");
  }
}

function animate(now) {
  if (game.running) {
    const elapsed = Math.min(0.05, (now - game.lastTime) / 1000);
    game.lastTime = now;
    game.spawnIn -= elapsed;
    if (game.spawnIn <= 0) {
      game.spawnIn = Math.max(0.55, 1.1 - game.score * 0.008);
      game.falling.push({
        object: chooseObject(),
        x: 20 + Math.random() * 360,
        y: -10,
        speed: 80 + Math.min(game.score, 60) * 2 + Math.random() * 40,
      });
    }
    for (let index = game.falling.length - 1; index >= 0 && game.running; index -= 1) {
      const item = game.falling[index];
      item.y += item.speed * elapsed;
      if (item.y > 240 && item.y < 290 && Math.abs(item.x - game.basketX) < 34) {
        if (item.object.dangerous) game.lives -= 1;
        else game.score += item.object.points;
        game.falling.splice(index, 1);
        if (game.lives <= 0) endGame();
      } else if (item.y > 310) {
        game.falling.splice(index, 1);
        if (!item.object.dangerous) {
          game.lives -= 1;
          if (game.lives <= 0) endGame();
        }
      }
    }
    if (game.direction) {
      game.basketX = Math.max(25, Math.min(375, game.basketX + game.direction * 320 * elapsed));
    }
  }
  drawGame();
  requestAnimationFrame(animate);
}

function moveBasket(event) {
  const rect = canvas.getBoundingClientRect();
  game.basketX = Math.max(25, Math.min(375, (event.clientX - rect.left) * 400 / rect.width));
}

canvas.addEventListener("pointermove", moveBasket);
canvas.addEventListener("pointerdown", (event) => {
  moveBasket(event);
  if (!game.running) startGame();
});
document.addEventListener("keydown", (event) => {
  if (event.key === "ArrowLeft") game.direction = -1;
  if (event.key === "ArrowRight") game.direction = 1;
  if (event.key === " " && !game.running) {
    startGame();
    event.preventDefault();
  }
});
document.addEventListener("keyup", (event) => {
  if (event.key === "ArrowLeft" || event.key === "ArrowRight") game.direction = 0;
});
requestAnimationFrame(animate);
