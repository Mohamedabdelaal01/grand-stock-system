import type { Role } from "@/lib/generated/prisma/enums";
import type { Action } from "@/lib/permissions";

/**
 * DECISIONS 123: «إزاي أعمل…؟» — the questions each role asks, answered in the words written on the
 * screen itself. When a button's text changes, change it here too.
 */
export interface HelpItem {
  key: string;
  q: string;
  steps: readonly string[];
  href: string;
  button: string;
  /** Shown only to an account that may do it. */
  needs: Action;
}

const H = {
  newContract: {
    q: "إزاي أسجّل عقد جديد؟",
    steps: [
      "اكتب رقم العقد واسم العميل وموبايله، ودوس «التالي: القطع».",
      "اكتب اسم الموديل واختاره، واختار اللون، وبعدين طقم كامل ولا قطع. دوس «ضيف للعقد».",
      "موديل مش على السيستم أو لون خاص؟ اختار «تصنيع» واكتب المطلوب في الملاحظة.",
      "دوس «التالي: مراجعة»، واختار ميعاد التسليم مع العميل، واحفظ العقد.",
    ],
    href: "/contracts/new",
    button: "سجّل عقد",
    needs: "contract.create",
  },
  whereContract: {
    q: "العميل بيسأل: حاجتي وصلت لفين؟",
    steps: ["اكتب اسم العميل أو رقم العقد في البحث.", "السطر الملوّن بيقولك العقد وصل لفين. الأخضر معناه جاهز يتسلّم.", "افتح العقد لو عايز تعرف كل قطعة لوحدها."],
    href: "/contracts",
    button: "دوّر على العقد",
    needs: "contract.view",
  },
  available: {
    q: "إزاي أعرف موديل موجود ولا لأ؟",
    steps: ["اكتب اسم الموديل في البحث.", "الكارت بيقولك فيه كام طقم كامل، وموجود فين.", "مش موجود؟ سجّل العقد عادي، والناقص بيروح المصنع لوحده بعد موافقة المدير."],
    href: "/stock",
    button: "افتح المخزون",
    needs: "stock.view",
  },
  problem: {
    q: "عميل استلم وعنده مشكلة في قطعة",
    steps: ["افتح عقد العميل.", "دوس «طلب صيانة» لو القطعة هتتصلّح عنده في البيت.", "علّم على القطعة واكتب المشكلة، ودوس «سجّل طلب الصيانة»."],
    href: "/contracts?view=delivered",
    button: "العقود اللي اتسلّمت",
    needs: "maintenance.record",
  },
  approve: {
    q: "إزاي أوافق على عقد السيلز سجّله؟",
    steps: ["افتح «الرئيسية». العقود المستنية موافقتك أول حاجة فيها.", "راجع القطع، ودوس «وافق». القطع بتتحجز للعميل، والناقص بيروح المصنع لوحده.", "لو مش موافق دوس «ارفض» واكتب السبب."],
    href: "/inbox",
    button: "المطلوب مني",
    needs: "reservation.decide",
  },
  display: {
    q: "عايز قطع للعرض في المعرض",
    steps: ["اختار «للعرض في الفرع».", "اختار الموديل واللون وعدد الأطقم.", "دوس «إرسال للمصنع». لما تخلص هتوصلك في تحويل على فرعك."],
    href: "/production/new",
    button: "طلب جديد",
    needs: "production.create",
  },
  transfer: {
    q: "إزاي أنقل قطع لمكان تاني؟",
    steps: ["اختار من فين لفين، واكتب اسم الموديل واختار القطع.", "دوس «ابعت لمدير الشركة يوافق».", "بعد ما يوافق افتح التحويل، ودوس «ابعت التحويل» لما العربية تتحرك."],
    href: "/transfers/new",
    button: "نقل جديد",
    needs: "transfer.manage",
  },
  transferIn: {
    q: "وصلتني قطع من مكان تاني",
    steps: ["افتح التحويل اللي وصل.", "عدّ القطع، ودوس «استلمت كل القطع».", "فيه قطعة ما وصلتش؟ علّم «وصلت» على اللي وصل بس، ودوس «قفل الاستلام»."],
    href: "/transfers",
    button: "التحويلات",
    needs: "transfer.receive",
  },
  returned: {
    q: "عميل رجّع قطعة",
    steps: ["اكتب رقم العقد أو اسم العميل، واختار العقد.", "دوس «راجعة» قدام كل قطعة رجعت، واختار حالتها والسبب.", "دوس «سجّل المرتجع». مدير الفرع بيقرر العميل ياخد بديل ولا لأ."],
    href: "/returns/new",
    button: "سجّل مرتجع",
    needs: "return.record",
  },
  editContract: {
    q: "العميل عايز يغيّر حاجة في العقد",
    steps: ["افتح العقد ودوس «عدّل العقد».", "شيل القطع اللي مش عايزها، وضيف الجديد، واكتب السبب.", "العقد دخل التصنيع؟ القطع بتقفل، وتقدر تغيّر الاسم والموبايل بس."],
    href: "/contracts",
    button: "افتح العقود",
    needs: "contract.edit",
  },
  receive: {
    q: "وصلت بضاعة، أعمل إيه؟",
    steps: ["افتح الطلب بتاع البضاعة اللي وصلت.", "عدّ القطع، واكتب استلمت كام سليم من كل نوع.", "فيه قطعة معيوبة؟ سجّلها مرفوضة واختار السبب، وهي بترجع تتصلّح.", "دوس «استلم». القطع بتتحجز لوحدها على عقد العميل."],
    href: "/warehouse",
    button: "استلم بضاعة",
    needs: "production.receive",
  },
  deliver: {
    q: "إزاي أسلّم عقد لعميل؟",
    steps: ["اختار العقد. مش بيظهر هنا غير العقود الكاملة.", "علّم على كل قطعة وهي خارجة.", "دوس «سلّم العقد كله»، والعقد بيتقفل."],
    href: "/deliver",
    button: "سلّم لعميل",
    needs: "delivery.deliver",
  },
  countNew: {
    q: "إزاي أعمل جرد؟",
    steps: ["اختار المكان والقسم ومين هيعدّ، ودوس «افتح الجلسة».", "لما العدّ يخلص بيرجعلك هنا.", "راجع الفروق، واعتمد الجرد أو رجّعه يتعدّ تاني."],
    href: "/counts",
    button: "الجرد",
    needs: "count.manage",
  },
  count: {
    q: "إزاي أعدّ؟",
    steps: ["افتح الجرد المطلوب منك.", "اكتب عدد كل قطعة شايفها قدامك. ما تخمّنش.", "خلصت؟ دوس «خلّصت — ابعت للاعتماد»."],
    href: "/counts",
    button: "افتح الجرد",
    needs: "count.scan",
  },
  bins: {
    q: "إزاي أسجّل القطعة محطوطة فين؟",
    steps: ["اختار «من غير مكان» أو الباكية اللي فيها القطع.", "علّم على القطع، واختار الباكية الجديدة من «انقلها لـ»."],
    href: "/warehouse/bins",
    button: "أماكن القطع",
    needs: "units.bin",
  },
  start: {
    q: "جالي طلب جديد، أعمل إيه؟",
    steps: ["دوس «جديدة» فوق، وهتلاقي الطلبات اللي لسه ما بدأتش.", "خشب: دوس «ابدأ التصنيع» واكتب هيخلص يوم إيه.", "انتريهات وركنات: اختار المورد ودوس «اتطلب من المورد»."],
    href: "/factory?show=new",
    button: "الطلبات الجديدة",
    needs: "production.advance",
  },
  finish: {
    q: "طلب خلص، أسجّله إزاي؟",
    steps: ["دوس «شغّالة» فوق، وهتلاقي الطلبات اللي بتتعمل.", "خشب: دوس «خلص». انتريهات: دوس «المورد بعته».", "المخزن بيجيله إشعار يستلمها، ومش مطلوب منك حاجة تاني."],
    href: "/factory?show=working",
    button: "الطلبات الشغّالة",
    needs: "production.advance",
  },
  late: {
    q: "الطلب هيتأخر عن ميعاده",
    steps: ["دوس «ميعادها عدّى» فوق.", "غيّر اليوم قدام الطلب. الفرع بيشوف الميعاد الجديد على طول."],
    href: "/factory?show=late",
    button: "اللي ميعادها عدّى",
    needs: "production.advance",
  },
  ceoApprove: {
    q: "إيه اللي محتاج موافقتي؟",
    steps: ["افتح «الرئيسية». اللي مستنيك أول حاجة فيها، ولو مفيش هيقولك.", "نقل قطع بين الأماكن، أو فرع عايز ياخد من أرضية فرع تاني: دوس «وافق» أو «ارفض»."],
    href: "/home",
    button: "الرئيسية",
    needs: "transfer.approve",
  },
  ceoLate: {
    q: "مين العملاء اللي هيتأخروا؟",
    steps: ["افتح العقود، ودوس «هتتأخر».", "افتح أي عقد وهيقولك واقف عند مين ومتوقع يخلص إمتى."],
    href: "/contracts?late=1",
    button: "العقود اللي هتتأخر",
    needs: "dashboard.view",
  },
  reports: {
    q: "عايز تقرير أو ملف Excel",
    steps: ["اختار التقرير.", "اختار الفرع أو القسم أو الفترة من فوق.", "نزّله Excel أو اطبعه."],
    href: "/reports",
    button: "التقارير",
    needs: "reports.view",
  },
  addUser: {
    q: "إزاي أضيف موظف؟",
    steps: ["دوس «مستخدم جديد».", "اكتب اسمه وموبايله، واختار دوره وفرعه.", "اكتب باسورد مبدئي وابعتهوله. السيستم بيخليه يغيّره أول مرة يدخل."],
    href: "/admin/users",
    button: "المستخدمين",
    needs: "admin.users",
  },
  password: {
    q: "موظف نسي الباسورد أو ساب الشغل",
    steps: ["افتح المستخدمين ودوس «تعديل» قدام اسمه.", "نسي الباسورد؟ اكتبله باسورد جديد.", "ساب الشغل؟ شيل العلامة من «الحساب شغّال». شغله القديم بيفضل متسجّل."],
    href: "/admin/users",
    button: "المستخدمين",
    needs: "admin.users",
  },
  addModel: {
    q: "إزاي أضيف موديل؟",
    steps: ["ضيف الموديل واختار الفئة بتاعته.", "ضيف الألوان اللي بيتعمل بيها.", "اكتب الطقم فيه إيه: كام قطعة من كل نوع."],
    href: "/catalog",
    button: "الكتالوج",
    needs: "catalog.edit",
  },
} as const satisfies Record<string, Omit<HelpItem, "key">>;
type Key = keyof typeof H;

const BY_ROLE: Record<Role, readonly Key[]> = {
  SALES: ["newContract", "whereContract", "available", "problem"],
  BRANCH_MANAGER: ["approve", "newContract", "whereContract", "available", "editContract", "display", "transfer", "transferIn", "returned", "problem"],
  WAREHOUSE_MANAGER: ["receive", "deliver", "whereContract", "transfer", "transferIn", "returned", "bins", "countNew"],
  COUNTER: ["count"],
  FACTORY_MANAGER: ["start", "finish", "late", "reports"],
  CEO: ["ceoApprove", "ceoLate", "whereContract", "reports"],
  ADMIN: ["addUser", "password", "addModel"],
};

export function helpFor(role: Role, allowed: (a: Action) => boolean): HelpItem[] {
  return BY_ROLE[role].map((key) => ({ key, ...(H[key] as Omit<HelpItem, "key">) })).filter((x) => allowed(x.needs));
}
