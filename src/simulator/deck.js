const deck = document.querySelector("#deck");
const scenario = document.querySelector("#scenario");
const scale = document.querySelector("#scale");
const slot = document.querySelector("#slot");
const action = document.querySelector("#action");
const message = document.querySelector("#message");
const clock = document.querySelector("#clock");
const actionLabels = new Map(Array.from(action.options, ({ value, text }) => [value, text]));
const keys = [];
const formatter = new Intl.DateTimeFormat("pt-BR", { hour: "2-digit", minute: "2-digit" });
let state;
let loading = false;

function selectSlot(index) {
  slot.value = String(index);
  action.value = state?.slots[index].action ?? "";
  keys.forEach(({ button }, position) => button.classList.toggle("selected", position === index));
}

function render(next) {
  if (state?.scenario !== next.scenario) scenario.value = next.scenario;
  const selected = Number(slot.value);
  if (state?.slots[selected]?.action !== next.slots[selected].action) {
    action.value = next.slots[selected].action ?? "";
  }
  next.slots.forEach(({ action: assignment, image }, index) => {
    const { button, img } = keys[index];
    button.classList.toggle("empty", assignment === null);
    button.setAttribute("aria-label", `Tecla ${index + 1} · ${actionLabels.get(assignment ?? "")}`);
    img.hidden = !image;
    if (image && img.getAttribute("src") !== image) img.src = image;
  });
  state = next;
}

async function loadState() {
  if (loading) return;
  loading = true;
  try {
    const response = await fetch("/api/state", { cache: "no-cache" });
    if (!response.ok) throw new Error("Não foi possível ler as teclas.");
    render(await response.json());
    message.textContent = "";
  } catch (error) {
    message.textContent = error.message;
  } finally {
    loading = false;
  }
}

async function command(payload) {
  try {
    const response = await fetch("/api/command", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!response.ok) throw new Error((await response.json()).error);
    await loadState();
  } catch (error) {
    message.textContent = error.message;
  }
}

function createKey(index) {
  const button = document.createElement("button");
  const img = document.createElement("img");
  button.type = "button";
  button.className = "key empty";
  button.setAttribute("aria-label", `Tecla ${index + 1} · Vazia`);
  img.alt = "";
  img.hidden = true;
  button.append("+", img);
  deck.insertBefore(button, clock);
  slot.add(new Option(String(index + 1), String(index)));
  keys.push({ button, img });

  let started;
  let input;
  function begin(token) {
    if (started !== undefined) return false;
    selectSlot(index);
    if (!state?.slots[index].action) return false;
    started = performance.now();
    input = token;
    button.classList.add("pressing");
    return true;
  }
  function finish(token, cancelled = false) {
    if (started === undefined || token !== input) return;
    const duration = performance.now() - started;
    started = undefined;
    input = undefined;
    button.classList.remove("pressing");
    if (!cancelled) void command({ type: "press", slot: index, duration: Math.min(duration, 60_000) });
  }

  button.addEventListener("pointerdown", (event) => {
    if (event.button === 0 && begin(event.pointerId)) button.setPointerCapture(event.pointerId);
  });
  button.addEventListener("pointerup", (event) => finish(event.pointerId));
  button.addEventListener("lostpointercapture", (event) => finish(event.pointerId, true));
  button.addEventListener("keydown", (event) => {
    if (event.key !== " " && event.key !== "Enter") return;
    event.preventDefault();
    if (!event.repeat) begin(event.key);
  });
  button.addEventListener("keyup", (event) => {
    if (event.key !== " " && event.key !== "Enter") return;
    event.preventDefault();
    finish(event.key);
  });
  button.addEventListener("blur", () => finish(input, true));
  button.addEventListener("click", (event) => {
    if (event.detail === 0 && begin("click")) finish("click");
  });
}

for (let index = 0; index < 13; index++) createKey(index);
selectSlot(0);
slot.addEventListener("change", () => selectSlot(Number(slot.value)));
scale.addEventListener("change", () => deck.classList.toggle("enlarged", scale.value === "enlarged"));
scenario.addEventListener("change", () => void command({ type: "scenario", scenario: scenario.value }));
document.querySelector("#configuration").addEventListener("submit", (event) => {
  event.preventDefault();
  void command({ type: "assign", slot: Number(slot.value), action: action.value || null });
});
function updateClock() {
  clock.textContent = formatter.format(new Date());
}
updateClock();
void loadState();
setInterval(() => {
  updateClock();
  void loadState();
}, 300);
