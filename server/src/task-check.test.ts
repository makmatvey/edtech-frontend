/**
 * Проверка серверного оценивания заданий: сервер обязан считать ровно так же,
 * как раньше считал браузер, иначе верные ответы станут «неверными».
 * Числа сверяются с формулами из client/src/lib/tasks.ts и TaskPlayer.tsx.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkTask, gapSlots, normAnswer, shuffled } from "./services/task-check.js";

/* ───────── Вспомогательные: «решение» задания так, как это делает клиент ───────── */

/**
 * Тест: выбрать верные варианты. Клиент хранит исходные индексы вариантов
 * (клик передаёт элемент orders[qi], а в нём лежат исходные индексы), поэтому
 * «решение» — это просто q.correct. Перемешивание на проверку не влияет.
 */
function solveChoice(data: { questions: { options: string[]; correct: number[] }[] }) {
  return data.questions.map((q) => [...q.correct]);
}
/** Пары: соединить всё верно. Клиент шлёт объект {левый исходный индекс: правый исходный индекс}. */
function solvePairs(n: number) {
  const out: Record<number, number> = {};
  for (let i = 0; i < n; i++) out[i] = i;
  return out;
}
/** Пропуски: подставить первые допустимые ответы. */
function solveGaps(text: string) {
  return gapSlots(text).map((s) => s.answers[0]);
}
/**
 * Порядок: верная расстановка — исходный порядок [0,1,2,…].
 * Клиент хранит order[i] = исходный индекс элемента на месте i и считает верным order[i] === i,
 * поэтому решённое задание отправляет именно [0,1,2,…].
 */
function solveOrder(n: number) {
  return [...Array(n).keys()];
}
/** Группы: разложить каждую карточку в свою группу. */
function solveGroups(data: { groups: { items: string[] }[] }) {
  const out: Record<string, number> = {};
  data.groups.forEach((g, gi) => g.items.forEach((_, ii) => { out[`${gi}-${ii}`] = gi; }));
  return out;
}

/* ───────── Тесты ───────── */

test("задания: верное решение даёт полный балл по всем пяти типам", () => {
  const seed = 123456;

  const choice = { questions: [
    { q: "2+2", options: ["3", "4", "5"], correct: [1] },
    { q: "3·3", options: ["6", "9", "12"], correct: [1] },
    { q: "многочлен", options: ["a", "b", "c", "d"], correct: [0, 3] },
  ] };
  assert.deepEqual(checkTask("choice", choice, seed, solveChoice(choice)), { ok: 3, total: 3, perItem: [true, true, true] });

  const pairs = { pairs: [{ a: "2a·3a", b: "6a²" }, { a: "x(x+2)", b: "x²+2x" }, { a: "(a+b)-(a-b)", b: "2b" }, { a: "a²·a³", b: "a⁵" }] };
  assert.equal(checkTask("pairs", pairs, seed, solvePairs(4)).ok, 4);

  const gaps = { text: "Столица Беларуси — [Минск|Минск-город]. Река [Неман]." };
  assert.equal(checkTask("gaps", gaps, seed, solveGaps(gaps.text)).ok, 2);

  const order = { items: ["Постановка задачи", "Анализ", "Решение", "Проверка"] };
  assert.equal(checkTask("order", order, seed, solveOrder(4)).ok, 4);

  const groups = { groups: [{ name: "Чётные", items: ["2", "4"] }, { name: "Нечётные", items: ["1", "3", "5"] }] };
  assert.equal(checkTask("groups", groups, seed, solveGroups(groups)).ok, 5);
});

test("задания: неверные ответы не дают балла", () => {
  const seed = 999;
  const choice = { questions: [{ q: "2+2", options: ["3", "4", "5"], correct: [1] }] };
  assert.equal(checkTask("choice", choice, seed, [[0]]).ok, 0);
  assert.equal(checkTask("choice", choice, seed, [[2]]).ok, 0);
  assert.equal(checkTask("choice", choice, seed, [[]]).ok, 0);

  const order = { items: ["раз", "два", "три"] };
  // [1,2,0] — сдвиг: ни один элемент не на своём месте (в отличие от [2,1,0], где средний совпадает)
  assert.equal(checkTask("order", order, seed, [1, 2, 0]).ok, 0, "сдвинутый порядок — ни одного верного");
  assert.equal(checkTask("order", order, seed, [2, 1, 0]).ok, 1, "перевёрнутый порядок из трёх — средний на месте");

  const gaps = { text: "Ответ [верный]." };
  assert.equal(checkTask("gaps", gaps, seed, ["неверный"]).ok, 0);
});

test("задания: частичный балл считается по числу верных", () => {
  const seed = 42;
  const choice = { questions: [
    { q: "1", options: ["a", "b"], correct: [0] },
    { q: "2", options: ["a", "b"], correct: [0] },
  ] };
  // первый верно (индекс 0 — верный), второй — заведомо неверно (верный 0, прислан 1)
  const r = checkTask("choice", choice, seed, [[0], [1]]);
  assert.equal(r.total, 2);
  assert.equal(r.ok, 1, JSON.stringify(r));
});

test("задания: регистр, «ё» и знаки в пропусках не влияют на верность", () => {
  const text = "Город [Москва], река [Ёлка].";
  for (const v of ["москва", " МОСКВА ", "Москва.", "москва,"]) {
    assert.equal(checkTask("gaps", { text }, 1, [v, "елка"]).ok, 2, `вариант «${v}»`);
  }
  assert.equal(normAnswer("ЁЛКА"), "елка");
  assert.equal(normAnswer("  Минск,  "), "минск");
});

test("задания: подделка ответов не проходит", () => {
  const seed = 777;
  const choice = { questions: [{ q: "2+2", options: ["3", "4", "5"], correct: [1] }] };
  // мусор вместо структуры, чужие индексы, не-числа, выход за границы, вложенные объекты
  for (const bad of [null, undefined, 42, "строка", {}, [[]], [[-1]], [[99]], [["1"]], [[{ ok: true }]], [null]]) {
    const r = checkTask("choice", choice, seed, bad);
    assert.equal(r.ok, 0, `подделка ${JSON.stringify(bad)} не должна давать балл`);
  }
  // total всегда из задания, не из присланного
  assert.equal(checkTask("choice", choice, seed, [[0]]).total, 1);
  assert.equal(checkTask("choice", choice, seed, [[0]]).perItem.length, 1);
});

test("задания: повреждённые данные не роняют проверку", () => {
  for (const bad of [null, undefined, {}, { questions: "нет" }, { questions: [{}] }, { pairs: null }, { groups: [null] }]) {
    const r = checkTask("choice", bad, 1, []);
    assert.ok(r.ok === 0 && r.total === 0, `повреждение ${JSON.stringify(bad)} → 0/0`);
  }
  assert.deepEqual(checkTask("неизвестный", {}, 1, []), { ok: 0, total: 0, perItem: [] });
});

test("задания: перемешивание совпадает с клиентским", () => {
  // Числа получены из client/src/lib/tasks.ts:shuffled — копии обязаны совпадать,
  // иначе ученик увидит один порядок, а сервер будет проверять другой.
  assert.deepEqual(shuffled([0, 1, 2, 3, 4], 1), [1, 4, 3, 0, 2]);
  assert.deepEqual(shuffled([0, 1, 2, 3, 4, 5, 6, 7, 8, 9], 123456), [9, 4, 0, 8, 5, 3, 1, 7, 2, 6]);
  assert.deepEqual(shuffled([0, 1, 2], 7919), [1, 2, 0]);
  assert.deepEqual(shuffled([], 5), []);
  assert.deepEqual(shuffled([0], 5), [0]);
  // порядок не остаётся исходным — иначе «Порядок» решён без действий
  for (const seed of [1, 2, 3, 7, 7919]) {
    const arr = [0, 1, 2, 3];
    assert.notDeepEqual(shuffled(arr, seed), arr, `seed=${seed} не должен совпасть с исходным`);
  }
});
