/**
 * Проверка ответов интерактивных заданий — на сервере.
 *
 * Раньше результат считал браузер (`TaskPlayer`), а `POST /tasks/:assignmentId/submit`
 * принимал готовые `score`/`total`: ученик мог отправить любой балл, и он попадал
 * учителю в результаты. Здесь та же арифметика, что была в клиенте, но её выполняет
 * сервер — и он же выдаёт `seed`, по которому перемешаны варианты.
 *
 * Числа и правила обязаны совпадать с `client/src/lib/tasks.ts` (normAnswer, parseGaps,
 * shuffled) и `client/src/components/TaskPlayer.tsx` — иначе верные ответы будут
 * помечены как неверные. Расхождение стережёт тест task-check.test.ts.
 */
import { GAP_RE } from "./tasks.js";

/** Перемешивание, детерминированное по seed. Копия client/src/lib/tasks.ts:shuffled. */
export function shuffled<T>(arr: T[], seed: number): T[] {
  const a = [...arr];
  let x = seed || 1;
  const rnd = () => { x = (x * 1103515245 + 12345) & 0x7fffffff; return x / 0x7fffffff; };
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  // Не оставляем порядок совпадающим с исходным (иначе «Порядок» решён сразу)
  if (a.length > 2 && a.every((v, i) => v === arr[i])) a.push(a.shift()!);
  return a;
}

/** Сравнение текстового ответа: регистр, «ё», лишние пробелы и завершающие знаки не важны. */
export const normAnswer = (s: string) =>
  s.trim().toLowerCase().replace(/ё/g, "е").replace(/\s+/g, " ").replace(/[.,;:!?]+$/, "");

export type GapSlot = { answers: string[] };
/** Пропуски текста в порядке следования: «Столица — [Минск|Минск-город]» → один пропуск. */
export function gapSlots(text: string): GapSlot[] {
  const out: GapSlot[] = [];
  for (const m of text.matchAll(GAP_RE)) {
    out.push({ answers: m[1].split("|").map((s) => s.trim()).filter(Boolean) });
  }
  return out;
}

/** Правильные ответы задания — по типу. `seed` — тот, что сервер выдал вместе с заданием. */
export type TaskReview = { ok: number; total: number; perItem: boolean[] };

// ── Разбор присланных ответов ────────────────────────────────────────────────
// Клиент шлёт ответы в нейтральной форме; лишнее и неверных типов отбрасывается,
// чтобы подделкой структуры нельзя было обмануть подсчёт.

const int = (v: unknown): number | null => (typeof v === "number" && Number.isInteger(v) ? v : null);

export function checkChoice(data: any, seed: number, answer: unknown): TaskReview {
  // В зачёт идут только вопросы с вариантами: у повреждённой записи нет ни options, ни correct,
  // и она не должна ни попадать в знаменатель, ни считаться верной.
  const qs: any[] = (Array.isArray(data?.questions) ? data.questions : [])
    .filter((q: any) => q && typeof q === "object" && Array.isArray(q.options) && q.options.length > 0 && Array.isArray(q.correct));
  const given = Array.isArray(answer) ? answer : [];
  // Клиент хранит и отправляет ИСХОДНЫЕ индексы вариантов (orders[qi] содержит исходные,
  // клик передаёт именно их) и сравнивает с q.correct напрямую — перевод не нужен.
  void seed;
  const perItem = qs.map((q, qi) => {
    const chosen = Array.isArray(given[qi]) ? given[qi] : [];
    const uniq = [...new Set<number>(chosen.map(int).filter((x): x is number => x != null && x >= 0 && x < q.options.length))].sort((a, b) => a - b);
    const right = [...new Set<number>((q.correct as unknown[]).map(int).filter((x): x is number => x != null && x >= 0 && x < q.options.length))].sort((a, b) => a - b);
    // вопрос без единого верного варианта зачесть нельзя — иначе пустой ответ прошёл бы как верный
    return right.length > 0 && uniq.length === right.length && uniq.every((v, i) => v === right[i]);
  });
  return { ok: perItem.filter(Boolean).length, total: qs.length, perItem };
}

export function checkPairs(data: any, seed: number, answer: unknown): TaskReview {
  const n: number = (Array.isArray(data?.pairs) ? data.pairs : []).filter((p: any) => p && typeof p === "object").length;
  // Клиент держит links[левый исходный индекс] = правый исходный индекс и считает пару верной,
  // когда links[l] === l. Карточки на экране перемешаны (left, right), но связи — по исходным
  // индексам, поэтому проверяем прямо по ним.
  void seed;
  void shuffled;
  const links = new Map<number, number>();
  // Клиент шлёт объект links: { [левый исходный индекс]: правый исходный индекс }
  if (answer && typeof answer === "object" && !Array.isArray(answer)) {
    for (const [k, v] of Object.entries(answer as Record<string, unknown>)) {
      const l = int(Number(k)), r = int(v);
      if (l == null || r == null || l < 0 || l >= n || r < 0 || r >= n) continue;
      links.set(l, r);
    }
  }
  const perItem = [...Array(n).keys()].map((i) => links.get(i) === i);
  return { ok: perItem.filter(Boolean).length, total: n, perItem };
}

export function checkGaps(data: any, answer: unknown): TaskReview {
  const slots = gapSlots(typeof data?.text === "string" ? data.text : "");
  const given = Array.isArray(answer) ? answer : [];
  const perItem = slots.map((slot, i) => {
    const v = typeof given[i] === "string" ? given[i] : "";
    return slot.answers.some((a) => normAnswer(a) === normAnswer(v));
  });
  return { ok: perItem.filter(Boolean).length, total: slots.length, perItem };
}

export function checkOrder(data: any, seed: number, answer: unknown): TaskReview {
  const n: number = (Array.isArray(data?.items) ? data.items : []).filter((x: any) => typeof x === "string").length;
  // Клиент хранит order: на месте i — ИСХОДНЫЙ индекс элемента, и считает верным order[i] === i.
  // Значит правильный ответ — исходный порядок [0,1,…,n−1]; seed нужен лишь для показа.
  void seed;
  const given = Array.isArray(answer) ? answer.map(int) : [];
  const perItem = [...Array(n).keys()].map((i) => given[i] != null && given[i] >= 0 && given[i] < n && given[i] === i);
  return { ok: perItem.filter(Boolean).length, total: n, perItem };
}

export function checkGroups(data: any, seed: number, answer: unknown): TaskReview {
  const items: { id: string; group: number }[] = [];
  (Array.isArray(data?.groups) ? data.groups : []).forEach((g: any, gi: number) => {
    if (!g || typeof g !== "object") return;
    (Array.isArray(g.items) ? g.items : []).forEach((x: unknown, ii: number) => {
      if (typeof x === "string") items.push({ id: `${gi}-${ii}`, group: gi });
    });
  });
  shuffled(items, seed); // порядок карточек для сверки не нужен, но seed должен совпадать с клиентским
  const given: Record<string, number> = {};
  if (answer && typeof answer === "object" && !Array.isArray(answer)) {
    for (const [k, v] of Object.entries(answer as Record<string, unknown>)) {
      const g = int(v);
      if (g != null && g >= 0) given[k] = g;
    }
  }
  const perItem = items.map((x) => given[x.id] === x.group);
  return { ok: perItem.filter(Boolean).length, total: items.length, perItem };
}

/** Проверка по типу задания. Неизвестный тип или повреждённые данные — 0 из 0, а не исключение. */
export function checkTask(type: string, data: unknown, seed: number, answer: unknown): TaskReview {
  try {
    switch (type) {
      case "choice": return checkChoice(data, seed, answer);
      case "pairs": return checkPairs(data, seed, answer);
      case "gaps": return checkGaps(data, answer);
      case "order": return checkOrder(data, seed, answer);
      case "groups": return checkGroups(data, seed, answer);
      default: return { ok: 0, total: 0, perItem: [] };
    }
  } catch {
    return { ok: 0, total: 0, perItem: [] };
  }
}
