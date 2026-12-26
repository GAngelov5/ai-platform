import { stageOfNumber, type BootcampLanguage, type BootcampStage } from "./bootcamp-base.js";

/**
 * The 27 core questions. They are fixed in code, in both languages, and each comes from an
 * established business-analysis method. The screens show the plain question; "Why we ask" explains
 * its purpose and names the method.
 */

export type BootcampText = Readonly<Record<BootcampLanguage, string>>;

export const QUESTION_IDS = [
  "q1", "q2", "q3", "q4", "q5", "q6", "q7", "q8", "q9", "q10", "q11", "q12", "q13", "q14",
  "q15", "q16", "q17", "q18", "q19", "q20", "q21", "q22", "q23", "q24", "q25", "q26", "q27",
] as const;
export type QuestionId = (typeof QUESTION_IDS)[number];

export const isQuestionId = (v: string): v is QuestionId => QUESTION_IDS.some((q) => q === v);
export const numberOfQuestion = (id: QuestionId): number => QUESTION_IDS.indexOf(id) + 1;

export const BOOTCAMP_METHODS = {
  canvas: { en: "Business Model Canvas", bg: "Business Model Canvas (платно на бизнес модела)" },
  solutionTree: { en: "Opportunity Solution Tree", bg: "Opportunity Solution Tree (дърво на възможностите)" },
  domain: { en: "Domain modelling", bg: "Моделиране на бизнес област" },
  sipoc: { en: "SIPOC", bg: "SIPOC (от доставчика до клиента)" },
  valueStream: { en: "Value stream mapping", bg: "Карта на потока на стойността" },
  spinSituation: { en: "SPIN: situation", bg: "SPIN: ситуация" },
  spinProblem: { en: "SPIN: problem", bg: "SPIN: проблем" },
  spinImplication: { en: "SPIN: implication", bg: "SPIN: последици" },
  spinNeed: { en: "SPIN: need-payoff", bg: "SPIN: полза от решението" },
} as const satisfies Record<string, BootcampText>;
export type BootcampMethod = keyof typeof BOOTCAMP_METHODS;

/** How a question is answered; each type has one input on screen. */
export type QuestionType =
  | "text"
  | "chipsText"
  | "choiceText"
  | "measure"
  | "teams"
  | "items"
  | "usage"
  | "records"
  | "fields"
  | "stages"
  | "connections"
  | "duplicates"
  | "process"
  | "pickStep"
  | "pickSteps"
  | "approvals"
  | "problems"
  | "figures"
  | "effects"
  | "causes"
  | "ranking"
  | "lead";

export interface BootcampQuestion {
  id: QuestionId;
  number: number;
  stage: BootcampStage;
  type: QuestionType;
  method: BootcampMethod;
  text: BootcampText;
  why: BootcampText;
  /** Ready answers to tap; people can always add their own. */
  chips?: readonly BootcampText[];
  /** The options of a single choice; the id is stored. */
  choices?: readonly (BootcampText & { id: string })[];
}

const texts = (...pairs: readonly (readonly [en: string, bg: string])[]): BootcampText[] => pairs.map(([en, bg]) => ({ en, bg }));

type Definition = Omit<BootcampQuestion, "id" | "number" | "stage">;

const DEFINITIONS = {
  q1: {
    type: "text",
    method: "canvas",
    text: { en: "What do you sell, and to whom?", bg: "Какво продавате и на кого?" },
    why: { en: "Everything else in the business exists to serve these customers, so we start here.", bg: "Всичко останало в бизнеса съществува заради тези клиенти, затова започваме оттук." },
  },
  q2: {
    type: "chipsText",
    method: "canvas",
    text: { en: "How do customers find you and buy from you?", bg: "Как ви намират клиентите и как купуват от вас?" },
    why: { en: "The way a sale starts shows which steps and records come first.", bg: "Начинът, по който започва една продажба, показва кои стъпки и записи идват първи." },
    chips: texts(["Recommendations", "Препоръки"], ["Website", "Уебсайт"], ["Phone", "Телефон"], ["Email", "Имейл"], ["Sales visits", "Посещения от търговец"], ["Online shop", "Онлайн магазин"], ["Physical shop", "Магазин на място"], ["Social media", "Социални мрежи"], ["Tenders", "Търгове и конкурси"]),
  },
  q3: {
    type: "text",
    method: "canvas",
    text: { en: "What brings in the most money, and what costs the most?", bg: "Какво носи най-много приходи и какво струва най-много?" },
    why: { en: "Improvements matter most close to the largest income and the largest costs.", bg: "Подобренията имат най-голям ефект там, където са най-големите приходи и разходи." },
  },
  q4: {
    type: "choiceText",
    method: "solutionTree",
    text: { en: "Which one result do you most want to improve in the next 12 months?", bg: "Кой един резултат най-много искате да подобрите през следващите 12 месеца?" },
    why: { en: "One clear goal lets us rank the improvements. With several goals, everything looks equally important.", bg: "Една ясна цел ни позволява да подредим подобренията. При няколко цели всичко изглежда еднакво важно." },
    choices: [
      { id: "sales", en: "More sales", bg: "Повече продажби" },
      { id: "costs", en: "Lower costs", bg: "По-ниски разходи" },
      { id: "speed", en: "Faster delivery", bg: "По-бързо изпълнение" },
      { id: "quality", en: "Fewer mistakes", bg: "По-малко грешки" },
      { id: "customers", en: "Happier customers", bg: "По-доволни клиенти" },
      { id: "workload", en: "Less overload for the team", bg: "По-малко претоварване на екипа" },
      { id: "other", en: "Something else", bg: "Друго" },
    ],
  },
  q5: {
    type: "measure",
    method: "solutionTree",
    text: { en: "How do you measure it: where is it now, and where should it be?", bg: "Как го измервате: докъде сте сега и докъде искате да стигнете?" },
    why: { en: "A number now and a target later show whether the plan works.", bg: "Числото сега и целта после показват дали планът работи." },
  },
  q6: {
    type: "teams",
    method: "canvas",
    text: { en: "Which teams do you have, and how many people are in each?", bg: "Какви екипи имате и по колко души са във всеки?" },
    why: { en: "Teams show who does the work and how many people a problem touches.", bg: "Екипите показват кой върши работата и колко души засяга един проблем." },
  },
  q7: {
    type: "items",
    method: "canvas",
    text: { en: "Which tools do you work in?", bg: "С какви инструменти работите?" },
    why: { en: "Information gets lost most often between two tools.", bg: "Информацията най-често се губи между два инструмента." },
    chips: texts(["ERP", "ERP"], ["CRM", "CRM"], ["Accounting software", "Счетоводен софтуер"], ["Spreadsheets", "Електронни таблици"], ["Email", "Имейл"], ["Paper", "Хартия"], ["Chat (Viber, WhatsApp, Teams)", "Чат (Viber, WhatsApp, Teams)"], ["Shared folders", "Споделени папки"], ["Online shop", "Онлайн магазин"]),
  },
  q8: {
    type: "usage",
    method: "canvas",
    text: { en: "Which team uses which tool?", bg: "Кой екип с кой инструмент работи?" },
    why: { en: "It shows where one team can't see what another already knows.", bg: "Така се вижда къде един екип няма достъп до това, което друг вече знае." },
  },
  q9: {
    type: "text",
    method: "spinSituation",
    text: { en: "Who decides when something goes wrong?", bg: "Кой решава, когато нещо се обърка?" },
    why: { en: "Many delays are really waiting for one person's decision.", bg: "Много забавяния всъщност са чакане на решение от един човек." },
  },
  q10: {
    type: "items",
    method: "domain",
    text: { en: "What do you keep records of?", bg: "За какво водите записи?" },
    why: { en: "These are the things your business really works with. They become the centre of the map.", bg: "Това са нещата, с които бизнесът ви реално работи. Те стават центърът на картата." },
    chips: texts(["Customers", "Клиенти"], ["Orders", "Поръчки"], ["Products", "Продукти"], ["Offers", "Оферти"], ["Invoices", "Фактури"], ["Deliveries", "Доставки"], ["Suppliers", "Доставчици"], ["Projects", "Проекти"], ["Contracts", "Договори"], ["Complaints", "Рекламации"], ["Machines", "Машини"], ["Employees", "Служители"]),
  },
  q11: {
    type: "records",
    method: "domain",
    text: { en: "For the most important ones: where is the record kept, and who keeps it correct?", bg: "За най-важните от тях: къде се пази записът и кой се грижи да е верен?" },
    why: { en: "A record without one place and one owner is where mistakes start.", bg: "Грешките започват от запис, който няма едно място и един отговорник." },
  },
  q12: {
    type: "fields",
    method: "domain",
    text: { en: "What do you write down about each one?", bg: "Какво записвате за всяко от тях?" },
    why: { en: "It shows what you already know and what people have to ask about again.", bg: "Така се вижда какво вече знаете и какво хората трябва да питат отново." },
    chips: texts(["Name", "Име"], ["Number", "Номер"], ["Date", "Дата"], ["Amount", "Сума"], ["Quantity", "Количество"], ["Status", "Статус"], ["Contact person", "Лице за контакт"], ["Address", "Адрес"], ["Deadline", "Срок"], ["Responsible person", "Отговорник"], ["Notes", "Бележки"]),
  },
  q13: {
    type: "stages",
    method: "domain",
    text: { en: "Which stages does each one go through?", bg: "През какви етапи минава всяко от тях?" },
    why: { en: "Work gets stuck between two stages, so we need to know them.", bg: "Работата засяда между два етапа, затова трябва да ги знаем." },
    chips: texts(["New", "Нова"], ["Confirmed", "Потвърдена"], ["In progress", "В работа"], ["Ready", "Готова"], ["Delivered", "Доставена"], ["Paid", "Платена"], ["Closed", "Приключена"], ["Cancelled", "Отказана"]),
  },
  q14: {
    type: "connections",
    method: "domain",
    text: { en: "How are they connected?", bg: "Как са свързани помежду си?" },
    why: { en: "“One customer places many orders” tells us how one change affects the rest.", bg: "„Един клиент прави много поръчки“ ни показва как една промяна засяга останалото." },
  },
  q15: {
    type: "duplicates",
    method: "domain",
    text: { en: "Which of them have duplicates, or different names in different places?", bg: "Кои от тях се повтарят или се наричат различно на различни места?" },
    why: { en: "Duplicates make people check everything twice.", bg: "Заради повторенията хората проверяват всичко по два пъти." },
  },
  q16: {
    type: "process",
    method: "sipoc",
    text: { en: "Take your most important process. What starts it, what are its steps, and who receives the result?", bg: "Вземете най-важния си процес. Какво го започва, какви са стъпките и кой получава резултата?" },
    why: { en: "One process seen from start to customer shows more than ten seen in part.", bg: "Един процес, проследен от началото до клиента, показва повече от десет, видени отчасти." },
  },
  q17: {
    type: "pickStep",
    method: "valueStream",
    text: { en: "Where does the work wait longest?", bg: "Къде работата чака най-дълго?" },
    why: { en: "Most of the time in a process is waiting, not work.", bg: "По-голямата част от времето в един процес е чакане, а не работа." },
  },
  q18: {
    type: "pickSteps",
    method: "valueStream",
    text: { en: "Where is the same information typed in twice?", bg: "Къде една и съща информация се въвежда два пъти?" },
    why: { en: "Typing something twice costs time and creates two versions of the truth.", bg: "Двойното въвеждане губи време и създава две версии на истината." },
  },
  q19: {
    type: "approvals",
    method: "valueStream",
    text: { en: "Which steps need someone's approval?", bg: "Кои стъпки изискват нечие одобрение?" },
    why: { en: "Some approvals protect the business, others only slow it down.", bg: "Някои одобрения пазят бизнеса, други само го бавят." },
  },
  q20: {
    type: "problems",
    method: "spinProblem",
    text: { en: "Think of the last few times something went wrong or took too long. What happened?", bg: "Спомнете си последните няколко пъти, когато нещо се обърка или се проточи. Какво се случи?" },
    why: { en: "Real cases are more reliable than general opinions.", bg: "Истинските случаи са по-надеждни от общите впечатления." },
  },
  q21: {
    type: "figures",
    method: "spinImplication",
    text: { en: "For each: how often does it happen, how much time is lost each time, and for how many people?", bg: "За всеки: колко често се случва, колко време се губи всеки път и за колко души?" },
    why: { en: "These three numbers are all we use to calculate the cost. A rough estimate is fine.", bg: "Само с тези три числа изчисляваме загубата. Приблизителна оценка е достатъчна." },
  },
  q22: {
    type: "effects",
    method: "spinImplication",
    text: { en: "What does it lead to?", bg: "До какво води това?" },
    why: { en: "A small delay can cost a customer, and hours alone don't show that.", bg: "Малко забавяне може да струва клиент, а само часовете не го показват." },
    chips: texts(["Lost orders", "Изгубени поръчки"], ["Unhappy customers", "Недоволни клиенти"], ["Overtime", "Извънреден труд"], ["Mistakes", "Грешки"], ["Late payments", "Забавени плащания"], ["Extra costs", "Допълнителни разходи"], ["Tension in the team", "Напрежение в екипа"]),
  },
  q23: {
    type: "causes",
    method: "spinProblem",
    text: { en: "Why does it happen, and what have you already tried?", bg: "Защо се случва и какво вече опитахте?" },
    why: { en: "The plan should solve the cause, and not repeat what didn't work.", bg: "Планът трябва да реши причината и да не повтаря това, което не е помогнало." },
  },
  q24: {
    type: "ranking",
    method: "spinImplication",
    text: { en: "Which three hurt the most?", bg: "Кои три болят най-много?" },
    why: { en: "You feel things that the numbers don't show.", bg: "Вие усещате неща, които числата не показват." },
  },
  q25: {
    type: "chipsText",
    method: "spinSituation",
    text: { en: "What can't change?", bg: "Какво не може да се променя?" },
    why: { en: "A plan that ignores the limits is never carried out.", bg: "План, който не се съобразява с ограниченията, никога не се изпълнява." },
    chips: texts(["Budget", "Бюджет"], ["Number of people", "Брой хора"], ["Current ERP", "Сегашната ERP система"], ["Legal requirements", "Законови изисквания"], ["Contracts with customers", "Договори с клиенти"], ["Working hours", "Работно време"]),
  },
  q26: {
    type: "lead",
    method: "spinSituation",
    text: { en: "Who would lead improvements, and how many hours a week do they have?", bg: "Кой би водил подобренията и колко часа седмично има за това?" },
    why: { en: "The plan has to fit the time people really have.", bg: "Планът трябва да се побере във времето, което хората наистина имат." },
  },
  q27: {
    type: "text",
    method: "spinNeed",
    text: { en: "If your biggest problem were solved in 90 days, what would be different?", bg: "Ако най-големият ви проблем се реши до 90 дни, какво ще е различно?" },
    why: { en: "Your words here become the plan's measure of success.", bg: "С вашите думи тук ще мерим успеха на плана." },
  },
} as const satisfies Record<QuestionId, Definition>;

/** The core questions in order. */
export const BOOTCAMP_QUESTIONS: readonly BootcampQuestion[] = QUESTION_IDS.map((id, i) => ({ ...DEFINITIONS[id], id, number: i + 1, stage: stageOfNumber(i + 1) }));

export function questionOf(id: QuestionId): BootcampQuestion {
  const question = BOOTCAMP_QUESTIONS[QUESTION_IDS.indexOf(id)];
  if (question === undefined) throw new Error(`Unknown question ${id}`);
  return question;
}
