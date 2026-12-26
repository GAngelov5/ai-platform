/** Two made-up companies with every question answered: a bakery in English and a furniture maker in Bulgarian. */
import { BootcampAnswersSchema, type AnswerValue, type BootcampAnswers, type QuestionId } from "@platform/contracts";

type AllAnswers = { [Q in QuestionId]: AnswerValue<Q> };

const answered = (values: AllAnswers): BootcampAnswers => BootcampAnswersSchema.parse(Object.fromEntries(Object.entries(values).map(([id, value]) => [id, { state: "answered", value }])));

const BAKERY = {
  q1: { text: "Fresh bread and cakes, delivered every morning to hotels and cafés." },
  q2: { chips: ["Recommendations", "Phone", "Email"], text: "Hotels call the office before 16:00 for the next day." },
  q3: { text: "Hotels bring in the most. Flour and night shifts cost the most." },
  q4: { choice: "quality", text: "Fewer wrong deliveries." },
  q5: { measure: "Wrong deliveries a week", now: "12", target: "3" },
  q6: {
    teams: [
      { id: "office", name: "Office", people: 3 },
      { id: "bakers", name: "Bakers", people: 9 },
      { id: "drivers", name: "Drivers", people: 4 },
    ],
  },
  q7: {
    items: [
      { id: "email", name: "Email" },
      { id: "sheets", name: "Spreadsheets" },
      { id: "acc", name: "Accounting software" },
    ],
  },
  q8: {
    uses: [
      { teamId: "office", systemId: "email" },
      { teamId: "office", systemId: "sheets" },
      { teamId: "office", systemId: "acc" },
      { teamId: "bakers", systemId: "sheets" },
    ],
  },
  q9: { text: "Elena, the owner. If she is out, everybody waits." },
  q10: {
    items: [
      { id: "customer", name: "Customer" },
      { id: "order", name: "Order" },
      { id: "product", name: "Product" },
      { id: "invoice", name: "Invoice" },
    ],
  },
  q11: {
    records: [
      { thingId: "customer", systemId: "acc", teamId: "office" },
      { thingId: "order", systemId: "sheets", teamId: "office" },
    ],
  },
  q12: {
    fields: [
      { thingId: "customer", fields: [{ id: "f1", name: "Name" }, { id: "f2", name: "Address" }] },
      { thingId: "order", fields: [{ id: "f3", name: "Date" }, { id: "f4", name: "Quantity" }] },
    ],
  },
  q13: {
    stages: [{ thingId: "order", stages: [{ id: "s1", name: "New" }, { id: "s2", name: "Baked" }, { id: "s3", name: "Delivered" }] }],
  },
  q14: {
    links: [
      { id: "l1", fromId: "customer", fromMany: false, verb: "places", toId: "order", toMany: true },
      { id: "l2", fromId: "order", fromMany: true, verb: "contains", toId: "product", toMany: true },
    ],
  },
  q15: { thingIds: ["customer"], text: "The same hotel is written in three ways." },
  q16: {
    name: "From order to delivery",
    start: "A hotel calls or writes",
    steps: [
      { id: "take", name: "Take the order", teamId: "office", thingId: "order" },
      { id: "bake", name: "Bake", teamId: "bakers", thingId: "product" },
      { id: "deliver", name: "Deliver", teamId: "drivers", thingId: "order" },
      { id: "bill", name: "Send the invoice", teamId: "office", thingId: "invoice" },
    ],
    receiver: "The hotel's kitchen",
  },
  q17: { stepId: "take", text: "Orders wait until the office reads the emails." },
  q18: { stepIds: ["take", "bill"], text: "" },
  q19: { approvals: [{ stepId: "bill", who: "Elena" }] },
  q20: {
    problems: [
      { id: "wrong", name: "Wrong order delivered", description: "Two hotels got each other's boxes." },
      { id: "late", name: "Orders found late", description: "An email order was read after the baking had started." },
      { id: "retype", name: "Orders typed twice", description: "The office types each order into the spreadsheet and again into the accounting software." },
    ],
  },
  q21: {
    figures: [
      { problemId: "wrong", times: 3, per: "week", minutes: 90, people: 2 },
      { problemId: "late", times: 1, per: "week", minutes: 60, people: 3 },
      { problemId: "retype", times: 40, per: "day", minutes: 2, people: 1 },
    ],
  },
  q22: { effects: [{ problemId: "wrong", chips: ["Unhappy customers", "Extra costs"], text: "One hotel left us in spring." }] },
  q23: { causes: [{ problemId: "wrong", why: "Drivers read handwriting on the boxes.", tried: "Coloured stickers, for a week." }] },
  q24: { problemIds: ["wrong", "retype"] },
  q25: { chips: ["Budget"], text: "We can't replace the accounting software this year." },
  q26: { text: "Maria from the office", hours: 5 },
  q27: { text: "No hotel would have to call us about a wrong box." },
} satisfies AllAnswers;

const FURNITURE = {
  q1: { text: "Мебели по поръчка за домове и малки офиси." },
  q2: { chips: ["Препоръки", "Уебсайт"], text: "Клиентът праща запитване и идваме за замерване." },
  q3: { text: "Кухните носят най-много. Най-скъпи са материалите и преработките." },
  q4: { choice: "speed", text: "По-кратък срок от поръчка до монтаж." },
  q5: { measure: "Дни от поръчка до монтаж", now: "45", target: "30" },
  q6: {
    teams: [
      { id: "sales", name: "Търговци", people: 2 },
      { id: "design", name: "Проектанти", people: 2 },
      { id: "shop", name: "Цех", people: 8 },
    ],
  },
  q7: { items: [{ id: "crm", name: "CRM" }, { id: "paper", name: "Хартия" }, { id: "viber", name: "Viber" }] },
  q8: {
    uses: [
      { teamId: "sales", systemId: "crm" },
      { teamId: "sales", systemId: "viber" },
      { teamId: "design", systemId: "viber" },
      { teamId: "shop", systemId: "paper" },
    ],
  },
  q9: { text: "Собственикът Петър." },
  q10: { items: [{ id: "client", name: "Клиент" }, { id: "project", name: "Проект" }, { id: "material", name: "Материал" }] },
  q11: { records: [{ thingId: "client", systemId: "crm", teamId: "sales" }, { thingId: "project", systemId: "paper", teamId: "design" }] },
  q12: { fields: [{ thingId: "project", fields: [{ id: "f1", name: "Размери" }, { id: "f2", name: "Срок" }] }] },
  q13: { stages: [{ thingId: "project", stages: [{ id: "s1", name: "Запитване" }, { id: "s2", name: "Чертеж" }, { id: "s3", name: "Монтиран" }] }] },
  q14: {
    links: [
      { id: "l1", fromId: "client", fromMany: false, verb: "поръчва", toId: "project", toMany: true },
      { id: "l2", fromId: "project", fromMany: true, verb: "използва", toId: "material", toMany: true },
    ],
  },
  q15: { thingIds: ["material"], text: "Един и същ плот има различни имена в цеха и при доставчика." },
  q16: {
    name: "От запитване до монтаж",
    start: "Клиентът праща запитване",
    steps: [
      { id: "measure", name: "Замерване", teamId: "sales", thingId: "project" },
      { id: "draw", name: "Чертеж", teamId: "design", thingId: "project" },
      { id: "build", name: "Изработка", teamId: "shop", thingId: "material" },
      { id: "mount", name: "Монтаж", teamId: "shop", thingId: "project" },
    ],
    receiver: "Клиентът",
  },
  q17: { stepId: "draw", text: "Чертежите чакат одобрение от клиента." },
  q18: { stepIds: ["draw"], text: "" },
  q19: { approvals: [{ stepId: "draw", who: "Клиентът" }] },
  q20: {
    problems: [
      { id: "redo", name: "Преработки в цеха", description: "Цехът работи по стар чертеж и детайлите не пасват." },
      { id: "stock", name: "Липсващ материал", description: "Материалът се поръчва чак когато работата започне." },
      { id: "ask", name: "Клиенти питат докъде е поръчката", description: "Търговците звънят в цеха, за да разберат." },
    ],
  },
  q21: {
    figures: [
      { problemId: "redo", times: 6, per: "month", minutes: 240, people: 2 },
      { problemId: "stock", times: 2, per: "week", minutes: 120, people: 3 },
    ],
  },
  q22: { effects: [{ problemId: "redo", chips: ["Допълнителни разходи"], text: "Срокът се удължава с дни." }] },
  q23: { causes: [{ problemId: "redo", why: "Новият чертеж се праща по Viber и не стига до всички.", tried: "" }] },
  q24: { problemIds: ["redo"] },
  q25: { chips: ["Брой хора"], text: "" },
  q26: { text: "Мария, проектант", hours: 4 },
  q27: { text: "Кухнята се монтира от първия път." },
} satisfies AllAnswers;

export const bakery = (): BootcampAnswers => answered(BAKERY);
export const furniture = (): BootcampAnswers => answered(FURNITURE);
export const BAKERY_VALUES: AllAnswers = BAKERY;
export const FURNITURE_VALUES: AllAnswers = FURNITURE;
