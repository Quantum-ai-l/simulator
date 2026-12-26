"""Справочник помощника: квантовые термины и «что за что отвечает» в интерфейсе.

Используется двумя способами:
  • целиком попадает в системный промпт языковой модели (Claude / Ollama) —
    модель опирается на него, а не выдумывает несуществующие кнопки;
  • без модели (провайдер offline или модель недоступна) помощник находит
    подходящую статью по ключевым словам и отвечает ею.

Ключевые слова — начала слов в нижнем регистре на ru/kk/en. Слово с «=» в начале
должно совпасть целиком (иначе «h» находилось бы в любом английском слове).
Слово с «~» — «слабое»: общее существительное вроде «гейт», которое встречается в
вопросах о чём угодно («как удалить гейт») и не должно перевешивать действие.
"""

import re
from dataclasses import dataclass


@dataclass(frozen=True)
class Entry:
    id: str
    keywords: tuple[str, ...]
    title: dict[str, str]
    text: dict[str, str]


ENTRIES: tuple[Entry, ...] = (
    Entry(
        "platform",
        ("платформ", "platform", "что это", "what is this", "что умеешь", "what can you", "помо", "help", "привет",
         "hello", "сәлем", "көмек", "с чего начать", "начать", "start", "бастау"),
        {"ru": "Что умеет платформа", "en": "What the platform does", "kk": "Платформа не істейді"},
        {
            "ru": "QPlatform — веб-платформа лаборатории Quantum AI. В «Редакторе схем» вы собираете квантовые схемы "
                  "мышью, запускаете их на симуляторах или на приборах SpinQ и разбираете результат. Спросите меня о любом "
                  "термине (кубит, гейт, запутанность), о любой кнопке или панели — или нажмите «Объясни мою схему».",
            "en": "QPlatform is the Quantum AI lab's web platform. In the Circuit composer you build quantum circuits with the "
                  "mouse, run them on simulators or on the SpinQ devices and study the results. Ask me about any term "
                  "(qubit, gate, entanglement), any button or panel, or press “Explain my circuit”.",
            "kk": "QPlatform — Quantum AI зертханасының веб-платформасы. «Схема редакторында» кванттық схемаларды тінтуірмен "
                  "құрастырып, симуляторларда немесе SpinQ құрылғыларында іске қосып, нәтижені талдайсыз. Кез келген термин "
                  "(кубит, гейт, шатасу), кез келген батырма немесе панель туралы сұраңыз — немесе «Схемамды түсіндір» "
                  "батырмасын басыңыз.",
        },
    ),
    Entry(
        "qubit",
        ("~кубит", "~qubit"),
        {"ru": "Кубит", "en": "Qubit", "kk": "Кубит"},
        {
            "ru": "Кубит — квантовый аналог бита. До измерения он описывается двумя амплитудами — «весами» состояний |0⟩ и "
                  "|1⟩. При измерении кубит случайно выдаёт 0 или 1, а вероятности равны квадратам модулей амплитуд. "
                  "В редакторе каждый кубит — горизонтальный провод q[0], q[1], …; число проводов меняется кнопками «−» и «+» "
                  "рядом с надписью «Кубиты».",
            "en": "A qubit is the quantum counterpart of a bit. Before measurement it is described by two amplitudes, the "
                  "“weights” of |0⟩ and |1⟩. When measured it randomly gives 0 or 1, with probabilities equal to the squared "
                  "magnitudes of the amplitudes. In the composer each qubit is a horizontal wire q[0], q[1], …; change the "
                  "number of wires with the “−” and “+” buttons next to “Qubits”.",
            "kk": "Кубит — биттің кванттық баламасы. Өлшенгенге дейін ол екі амплитудамен — |0⟩ және |1⟩ күйлерінің "
                  "«салмақтарымен» сипатталады. Өлшегенде кубит кездейсоқ 0 немесе 1 береді, ал ықтималдықтар амплитудалар "
                  "модульдерінің квадраттарына тең. Редакторда әр кубит — көлденең сым q[0], q[1], …; сым санын «Кубиттер» "
                  "жазуының жанындағы «−» және «+» батырмалары өзгертеді.",
        },
    ),
    Entry(
        "superposition",
        ("суперпоз", "superpos"),
        {"ru": "Суперпозиция", "en": "Superposition", "kk": "Суперпозиция"},
        {
            "ru": "Суперпозиция — состояние, в котором у кубита ненулевые амплитуды и у |0⟩, и у |1⟩. Это не «и 0, и 1 "
                  "одновременно» в бытовом смысле: при измерении всегда получается одно значение, но какое — случайно. "
                  "Главное — амплитуды могут складываться и гасить друг друга (интерференция), на этом работают квантовые "
                  "алгоритмы. Гейт H превращает |0⟩ в суперпозицию 50/50.",
            "en": "Superposition is a state in which a qubit has non-zero amplitudes for both |0⟩ and |1⟩. It is not “0 and 1 "
                  "at the same time” in the everyday sense: a measurement always gives one value, but which one is random. "
                  "The key point is that amplitudes can add up or cancel each other (interference), and quantum algorithms "
                  "rely on that. The H gate turns |0⟩ into a 50/50 superposition.",
            "kk": "Суперпозиция — кубиттің |0⟩ үшін де, |1⟩ үшін де нөлдік емес амплитудалары болатын күйі. Бұл тұрмыстық "
                  "мағынадағы «бір мезгілде әрі 0, әрі 1» емес: өлшеу әрқашан бір мән береді, бірақ қайсысы — кездейсоқ. "
                  "Ең маңыздысы — амплитудалар қосылып немесе бірін-бірі жоя алады (интерференция), кванттық алгоритмдер "
                  "осыған сүйенеді. H гейті |0⟩ күйін 50/50 суперпозицияға айналдырады.",
        },
    ),
    Entry(
        "measurement",
        ("измер", "measur", "shot", "шот", "count", "гистограм", "histogram", "өлше", "распредел", "distribution"),
        {"ru": "Измерение, shots и counts", "en": "Measurement, shots and counts", "kk": "Өлшеу, shots және counts"},
        {
            "ru": "Измерение (гейт M) превращает кубит в обычный бит. Результат случаен, поэтому схему запускают много раз — "
                  "это параметр shots, например 1024, — и считают, сколько раз выпал каждый вариант (counts). Гистограмма на "
                  "вкладке «Результат» показывает долю каждого варианта. Если в схеме нет измерений, платформа сама измеряет "
                  "все кубиты в конце.",
            "en": "A measurement (the M gate) turns a qubit into an ordinary bit. The result is random, so the circuit is run "
                  "many times — that's the shots setting, for example 1024 — and each outcome is counted (counts). The "
                  "histogram on the Result tab shows the share of each outcome. If the circuit has no measurements, the "
                  "platform measures all qubits at the end.",
            "kk": "Өлшеу (M гейті) кубитті кәдімгі битке айналдырады. Нәтиже кездейсоқ, сондықтан схема көп рет іске "
                  "қосылады — бұл shots параметрі, мысалы 1024 — және әр нұсқаның неше рет түскені саналады (counts). "
                  "«Нәтиже» қойындысындағы гистограмма әр нұсқаның үлесін көрсетеді. Схемада өлшеу болмаса, платформа "
                  "соңында барлық кубиттерді өзі өлшейді.",
        },
    ),
    Entry(
        "gate",
        ("~гейт", "~вентил", "~gate"),
        {"ru": "Гейт", "en": "Gate", "kk": "Гейт"},
        {
            "ru": "Гейт — операция над одним или несколькими кубитами, как функция в программе. Однокубитные гейты (X, H, S, "
                  "T…) меняют состояние одного кубита, двухкубитные (CX, CZ, SWAP…) связывают два кубита, а вращения (RX, RY, "
                  "RZ) имеют параметр-угол. Гейты перетаскиваются из «Палитры» слева на провода; порядок слева направо — "
                  "порядок выполнения.",
            "en": "A gate is an operation on one or more qubits, like a function in a program. Single-qubit gates (X, H, S, "
                  "T…) change one qubit, two-qubit gates (CX, CZ, SWAP…) link two qubits, and rotations (RX, RY, RZ) take "
                  "an angle parameter. Drag gates from the Palette on the left onto the wires; left to right is the order "
                  "of execution.",
            "kk": "Гейт — бір немесе бірнеше кубитке қолданылатын операция, бағдарламадағы функция сияқты. Бір кубиттік "
                  "гейттер (X, H, S, T…) бір кубиттің күйін өзгертеді, екі кубиттіктер (CX, CZ, SWAP…) екі кубитті "
                  "байланыстырады, ал бұрулардың (RX, RY, RZ) бұрыш параметрі бар. Гейттер сол жақтағы «Палитрадан» "
                  "сымдарға сүйреледі; солдан оңға қарай реті — орындалу реті.",
        },
    ),
    Entry(
        "hadamard",
        ("адамар", "hadamard", "=h"),
        {"ru": "Гейт H (Адамар)", "en": "The H (Hadamard) gate", "kk": "H гейті (Адамар)"},
        {
            "ru": "H (Адамар) переводит |0⟩ в равную суперпозицию (|0⟩+|1⟩)/√2, а |1⟩ — в (|0⟩−|1⟩)/√2. Если измерить "
                  "кубит сразу после H, выпадет 0 или 1 примерно поровну. Два H подряд возвращают исходное состояние — "
                  "это пример интерференции.",
            "en": "H (Hadamard) turns |0⟩ into the equal superposition (|0⟩+|1⟩)/√2 and |1⟩ into (|0⟩−|1⟩)/√2. If you "
                  "measure right after H, you get 0 or 1 about half the time each. Two H gates in a row restore the "
                  "original state, which is an example of interference.",
            "kk": "H (Адамар) |0⟩ күйін (|0⟩+|1⟩)/√2 тең суперпозициясына, ал |1⟩ күйін (|0⟩−|1⟩)/√2 күйіне айналдырады. "
                  "H-тан кейін бірден өлшесеңіз, 0 немесе 1 шамамен тең жиілікпен түседі. Қатарынан екі H бастапқы күйді "
                  "қайтарады — бұл интерференцияның мысалы.",
        },
    ),
    Entry(
        "pauli",
        ("паули", "pauli", "=x", "=y", "=z", "=not"),
        {"ru": "Гейты X, Y, Z (Паули)", "en": "The X, Y, Z (Pauli) gates", "kk": "X, Y, Z гейттері (Паули)"},
        {
            "ru": "X, Y, Z — гейты Паули. X — квантовое NOT: меняет |0⟩ и |1⟩ местами. Z не меняет вероятности, но "
                  "переворачивает знак (фазу) у |1⟩. Y сочетает оба действия. Фаза не видна в гистограмме напрямую, но "
                  "влияет на следующие гейты — её можно посмотреть в таблице «Вектор состояния».",
            "en": "X, Y and Z are the Pauli gates. X is the quantum NOT: it swaps |0⟩ and |1⟩. Z doesn't change the "
                  "probabilities but flips the sign (phase) of |1⟩. Y combines both. Phase isn't visible in the histogram "
                  "directly, but it affects later gates; you can see it in the Statevector table.",
            "kk": "X, Y, Z — Паули гейттері. X — кванттық NOT: |0⟩ мен |1⟩ орнын ауыстырады. Z ықтималдықтарды "
                  "өзгертпейді, бірақ |1⟩ таңбасын (фазасын) аударады. Y екеуін біріктіреді. Фаза гистограммада тікелей "
                  "көрінбейді, бірақ келесі гейттерге әсер етеді — оны «Күй векторы» кестесінен көруге болады.",
        },
    ),
    Entry(
        "cnot",
        ("cnot", "=cx", "управл", "контрол", "control", "басқару", "мақсат", "target", "цел"),
        {"ru": "Гейт CX (CNOT)", "en": "The CX (CNOT) gate", "kk": "CX (CNOT) гейті"},
        {
            "ru": "CX (CNOT) — двухкубитный гейт: «если управляющий кубит равен 1, переверни целевой». На схеме управляющий "
                  "кубит — чёрная точка, целевой — ⊕. Точку управления можно перетащить мышью на другой провод или выбрать "
                  "провода в панели «Свойства гейта». Вместе с H гейт CX создаёт запутанность (состояние Белла).",
            "en": "CX (CNOT) is a two-qubit gate: “if the control qubit is 1, flip the target”. In the circuit the control "
                  "is a black dot and the target is ⊕. You can drag the control dot to another wire or pick the wires in "
                  "the Gate properties panel. Together with H, CX creates entanglement (a Bell state).",
            "kk": "CX (CNOT) — екі кубиттік гейт: «басқарушы кубит 1-ге тең болса, нысананы аудар». Схемада басқарушы "
                  "кубит — қара нүкте, нысана — ⊕. Басқару нүктесін тінтуірмен басқа сымға сүйреуге немесе сымдарды "
                  "«Гейт қасиеттері» панелінде таңдауға болады. H-пен бірге CX шатасуды (Белл күйін) жасайды.",
        },
    ),
    Entry(
        "rotations",
        ("вращен", "поворот", "rotation", "=rx", "=ry", "=rz", "угол", "angle", "бұру", "бұрыш", "theta", "тета"),
        {"ru": "Вращения RX, RY, RZ", "en": "RX, RY, RZ rotations", "kk": "RX, RY, RZ бұрулары"},
        {
            "ru": "RX, RY, RZ поворачивают кубит на угол θ вокруг осей X, Y, Z сферы Блоха. Угол задаётся в панели «Свойства "
                  "гейта»: числом (1.57), именем параметра (theta) или выражением (2*theta + pi/4). Такие гейты — «ручки», "
                  "которые подбирает оптимизатор при обучении квантовых моделей.",
            "en": "RX, RY and RZ rotate a qubit by an angle θ around the X, Y and Z axes of the Bloch sphere. Set the angle in "
                  "the Gate properties panel as a number (1.57), a parameter name (theta) or an expression "
                  "(2*theta + pi/4). These gates are the “knobs” an optimizer tunes when training quantum models.",
            "kk": "RX, RY, RZ кубитті Блох сферасының X, Y, Z осьтерінің айналасында θ бұрышқа бұрады. Бұрыш «Гейт "
                  "қасиеттері» панелінде санмен (1.57), параметр атымен (theta) немесе өрнекпен (2*theta + pi/4) беріледі. "
                  "Мұндай гейттер — кванттық модельдерді үйреткенде оңтайландырғыш реттейтін «тұтқалар».",
        },
    ),
    Entry(
        "entanglement",
        ("запутан", "entangl", "белл", "bell", "шатас", "ghz"),
        {"ru": "Запутанность и состояние Белла", "en": "Entanglement and the Bell state", "kk": "Шатасу және Белл күйі"},
        {
            "ru": "Запутанность — связь кубитов, при которой их результаты зависят друг от друга. Пример — состояние Белла: "
                  "H на q[0], затем CX от q[0] к q[1]. Выпадает только 00 или 11, примерно поровну, и никогда 01 или 10. "
                  "У запутанного кубита нет собственного «чистого» состояния — на сфере Блоха его стрелка короче радиуса. "
                  "Готовая схема есть в «Примерах».",
            "en": "Entanglement links qubits so that their results depend on each other. Example — the Bell state: H on "
                  "q[0], then CX from q[0] to q[1]. You only get 00 or 11, about half the time each, and never 01 or 10. "
                  "An entangled qubit has no pure state of its own, so its Bloch-sphere arrow is shorter than the radius. "
                  "A ready-made circuit is under Examples.",
            "kk": "Шатасу — кубиттердің нәтижелері бір-біріне тәуелді болатын байланысы. Мысал — Белл күйі: q[0]-ге H, "
                  "содан кейін q[0]-ден q[1]-ге CX. Тек 00 немесе 11 түседі, шамамен тең, ал 01 мен 10 ешқашан түспейді. "
                  "Шатасқан кубиттің өз «таза» күйі жоқ — Блох сферасында оның көрсеткісі радиустан қысқа. Дайын схема "
                  "«Мысалдарда» бар.",
        },
    ),
    Entry(
        "bloch",
        ("блох", "bloch", "сфер", "sphere", "стрелк", "arrow"),
        {"ru": "Сфера Блоха", "en": "Bloch sphere", "kk": "Блох сферасы"},
        {
            "ru": "Сфера Блоха — наглядная картинка состояния одного кубита. Северный полюс — |0⟩, южный — |1⟩, экватор — "
                  "равные суперпозиции с разной фазой. Стрелка длины 1 означает чистое состояние; если стрелка короче, "
                  "кубит запутан с другими. Сферы показываются на вкладке «Результат» для схем до 6 кубитов.",
            "en": "The Bloch sphere is a picture of a single qubit's state. The north pole is |0⟩, the south pole is |1⟩, "
                  "and the equator holds equal superpositions with different phases. An arrow of length 1 means a pure "
                  "state; a shorter arrow means the qubit is entangled with others. Spheres appear on the Result tab for "
                  "circuits of up to 6 qubits.",
            "kk": "Блох сферасы — бір кубит күйінің көрнекі суреті. Солтүстік полюс — |0⟩, оңтүстік — |1⟩, экватор — "
                  "фазалары әртүрлі тең суперпозициялар. Ұзындығы 1 көрсеткі таза күйді білдіреді; көрсеткі қысқа болса, "
                  "кубит басқалармен шатасқан. Сфералар «Нәтиже» қойындысында 6 кубитке дейінгі схемалар үшін көрсетіледі.",
        },
    ),
    Entry(
        "statevector",
        ("вектор состоян", "statevector", "state vector", "амплитуд", "amplitude", "фаз", "phase", "күй вектор"),
        {"ru": "Вектор состояния", "en": "Statevector", "kk": "Күй векторы"},
        {
            "ru": "Вектор состояния — полный список амплитуд всех 2ⁿ базисных состояний. В таблице видны амплитуда "
                  "(комплексное число), вероятность (квадрат модуля) и фаза. Это «внутренности» схемы, доступные только на "
                  "симуляторе: реальный прибор выдаёт лишь результаты измерений.",
            "en": "The statevector is the full list of amplitudes for all 2ⁿ basis states. The table shows each amplitude "
                  "(a complex number), its probability (squared magnitude) and its phase. These are the circuit's "
                  "“internals”, available only on a simulator: a real device returns measurement results only.",
            "kk": "Күй векторы — барлық 2ⁿ базистік күйдің амплитудаларының толық тізімі. Кестеде амплитуда (комплекс сан), "
                  "ықтималдық (модуль квадраты) және фаза көрінеді. Бұл схеманың «ішкі құрылысы», тек симуляторда "
                  "қолжетімді: нақты құрылғы тек өлшеу нәтижелерін береді.",
        },
    ),
    Entry(
        "memory",
        ("памят", "memory", "сколько кубит", "how many qubit", "2^n", "2ⁿ", "жады", "гигабайт", "gigabyte", "не помещ"),
        {"ru": "Почему кубитов не может быть сколько угодно",
         "en": "Why the number of qubits is limited",
         "kk": "Неліктен кубит саны шектеулі"},
        {
            "ru": "Симулятор хранит 2ⁿ комплексных чисел по 16 байт, поэтому каждый лишний кубит удваивает память: "
                  "20 кубитов — 16 МБ, 30 — 16 ГБ, 34 — 256 ГБ. Платформа заранее считает память и отклоняет задачу с "
                  "понятным сообщением, если она не поместится. Для широких схем со слабой запутанностью есть метод MPS, "
                  "для схем только из гейтов Клиффорда — stabilizer.",
            "en": "A simulator stores 2ⁿ complex numbers of 16 bytes each, so every extra qubit doubles the memory: 20 qubits "
                  "need 16 MB, 30 need 16 GB, 34 need 256 GB. The platform estimates memory in advance and rejects a job "
                  "with a clear message if it won't fit. For wide, weakly entangled circuits use the MPS method; for "
                  "Clifford-only circuits use stabilizer.",
            "kk": "Симулятор әрқайсысы 16 байттық 2ⁿ комплекс санды сақтайды, сондықтан әр қосымша кубит жадыны екі есе "
                  "арттырады: 20 кубит — 16 МБ, 30 — 16 ГБ, 34 — 256 ГБ. Платформа жадыны алдын ала есептеп, сыймаса "
                  "тапсырманы түсінікті хабарламамен қабылдамайды. Әлсіз шатасқан кең схемалар үшін MPS әдісі, тек "
                  "Клиффорд гейттерінен тұратын схемалар үшін stabilizer бар.",
        },
    ),
    Entry(
        "methods",
        ("метод", "method", "mps", "stabilizer", "стабилизатор", "density", "плотност", "тығыздық", "әдіс"),
        {"ru": "Методы симуляции", "en": "Simulation methods", "kk": "Модельдеу әдістері"},
        {
            "ru": "Методы симуляции выбираются в панели «Запуск». «Вектор состояния» — точный, основной. «Матрица "
                  "плотности» умеет моделировать шум, но память растёт как 4ⁿ, предел 14 кубитов. MPS — приближённый, тянет "
                  "десятки кубитов при слабой запутанности. Stabilizer работает только с гейтами Клиффорда (H, S, CX…), "
                  "зато на сотнях кубитов.",
            "en": "Pick a simulation method in the Run panel. Statevector is exact and the default. Density matrix can model "
                  "noise, but memory grows as 4ⁿ, so the limit is 14 qubits. MPS is approximate and handles dozens of "
                  "qubits when entanglement is weak. Stabilizer only supports Clifford gates (H, S, CX…), but scales to "
                  "hundreds of qubits.",
            "kk": "Модельдеу әдістері «Іске қосу» панелінде таңдалады. «Күй векторы» — дәл, негізгі. «Тығыздық матрицасы» "
                  "шуды модельдей алады, бірақ жады 4ⁿ болып өседі, шегі 14 кубит. MPS — жуық әдіс, шатасу әлсіз болса "
                  "ондаған кубитті көтереді. Stabilizer тек Клиффорд гейттерімен (H, S, CX…) жұмыс істейді, бірақ жүздеген "
                  "кубитте.",
        },
    ),
    Entry(
        "transpilation",
        ("транспил", "transpil", "оптимизац", "optimiz", "компил", "compil", "оңтайланд"),
        {"ru": "Транспиляция", "en": "Transpilation", "kk": "Транспиляция"},
        {
            "ru": "Транспиляция — переписывание схемы под конкретное устройство, как Babel переписывает современный "
                  "JavaScript под старый браузер. Реальный прибор знает не все гейты и не любые пары кубитов, поэтому схема "
                  "обычно удлиняется. «Оптимизация» 0–3 в панели «Запуск» задаёт, насколько сильно транспилятор упрощает "
                  "схему. Отчёт «до/после» — на вкладке «Результат».",
            "en": "Transpilation rewrites a circuit for a specific device, much like Babel rewrites modern JavaScript for an "
                  "old browser. A real device supports only some gates and some qubit pairs, so the circuit usually gets "
                  "longer. The Optimization level 0–3 in the Run panel sets how hard the transpiler simplifies it. The "
                  "before/after report is on the Result tab.",
            "kk": "Транспиляция — схеманы нақты құрылғыға лайықтап қайта жазу, Babel заманауи JavaScript-ті ескі браузерге "
                  "қайта жазатыны сияқты. Нақты құрылғы барлық гейтті және кез келген кубит жұбын білмейді, сондықтан схема "
                  "әдетте ұзарады. «Іске қосу» панеліндегі 0–3 «Оңтайландыру» транспилятордың схеманы қаншалықты "
                  "жеңілдететінін анықтайды. «Дейін/кейін» есебі — «Нәтиже» қойындысында.",
        },
    ),
    Entry(
        "device",
        # «шум» — в отдельной статье noise; здесь вопрос «почему прибор шумит» находится по слову «прибор»
        ("прибор", "device", "spinq", "ямр", "nmr", "двойник", "twin", "реальн", "real", "құрылғ",
         "егіз", "вариац", "variation"),
        {"ru": "Реальный прибор SpinQ и цифровой двойник",
         "en": "The real SpinQ device and the digital twin",
         "kk": "Нақты SpinQ құрылғысы және цифрлық егіз"},
        {
            "ru": "SpinQ — настольные ЯМР-приборы лаборатории на 2–3 кубита. Реальный прибор шумит, поэтому, например, в "
                  "схеме Белла появляются «невозможные» 01 и 10. При запуске на прибор платформа параллельно считает ту же "
                  "схему на идеальном симуляторе («цифровой двойник») и рисует результаты рядом: столбцы — прибор, "
                  "пунктир — идеал. Ниже показана мера расхождения — полная вариация (0 — совпадают, 1 — совсем разные).",
            "en": "SpinQ devices are the lab's desktop NMR machines with 2–3 qubits. A real device is noisy, so a Bell "
                  "circuit, for example, also shows the “impossible” 01 and 10. When you run on a device, the platform runs "
                  "the same circuit on an ideal simulator (the “digital twin”) and draws both results together: bars are "
                  "the device, dashed outlines are the ideal. Below is the total variation distance (0 means identical, "
                  "1 means completely different).",
            "kk": "SpinQ — зертхананың 2–3 кубиттік үстел үстіндегі ЯМР құрылғылары. Нақты құрылғы шулы, сондықтан, "
                  "мысалы, Белл схемасында «мүмкін емес» 01 мен 10 пайда болады. Құрылғыда іске қосқанда платформа сол "
                  "схеманы идеал симуляторда да («цифрлық егіз») есептеп, нәтижелерді қатар салады: бағандар — құрылғы, "
                  "үзік сызық — идеал. Төменде айырмашылық өлшемі — толық вариация (0 — сәйкес, 1 — мүлде басқа).",
        },
    ),
    Entry(
        "bitorder",
        ("порядок бит", "bit order", "справа налево", "right to left", "оңнан солға", "биттер", "почему 01", "why 01", "ключ", "строк",
         "бит рет", "битов"),
        {"ru": "Как читать строки результата", "en": "How to read result strings", "kk": "Нәтиже жолдарын қалай оқу керек"},
        {
            "ru": "Строки результата читаются как в Qiskit: самый правый символ — бит c[0], левее — c[1] и так далее. "
                  "Поэтому «01» означает c[0] = 1, c[1] = 0. По умолчанию гейт M на проводе q[k] пишет результат в бит c[k].",
            "en": "Result strings are read as in Qiskit: the rightmost character is bit c[0], the next one to the left is "
                  "c[1], and so on. So “01” means c[0] = 1 and c[1] = 0. By default the M gate on wire q[k] writes to bit c[k].",
            "kk": "Нәтиже жолдары Qiskit-тегідей оқылады: ең оң жақтағы таңба — c[0] биті, оның солындағысы — c[1] және "
                  "т.с.с. Сондықтан «01» c[0] = 1, c[1] = 0 дегенді білдіреді. Әдепкі бойынша q[k] сымындағы M гейті "
                  "нәтижені c[k] битіне жазады.",
        },
    ),
    Entry(
        "parameters",
        ("параметр", "parameter", "trainable", "обучаем", "input", "входн", "fixed", "констант", "үйретілетін", "кіріс",
         "выражен", "expression", "өрнек", "параметрлер"),
        {"ru": "Параметры схемы и их роли", "en": "Circuit parameters and roles", "kk": "Схема параметрлері мен рөлдері"},
        {
            "ru": "Параметр — именованный угол, который используют в гейтах. Роли: «обучаемый» — вес модели, его "
                  "подбирает оптимизатор; «входной» — признак из данных (например, длина лепестка в Iris), его подставляют, "
                  "но не обучают; «константа» — фиксированное число. Параметры и их значения — в панели «Параметры схемы». "
                  "В выражениях разрешены числа, имена параметров, pi, e, + − * / ** и функции sin cos tan sqrt exp abs.",
            "en": "A parameter is a named angle used in gates. Roles: “trainable” is a model weight that the optimizer tunes; "
                  "“input” is a data feature (for example, petal length in Iris) that is substituted but not trained; "
                  "“constant” is a fixed number. Parameters and their values live in the Circuit parameters panel. "
                  "Expressions may use numbers, parameter names, pi, e, + − * / ** and the functions sin cos tan sqrt "
                  "exp abs.",
            "kk": "Параметр — гейттерде қолданылатын атаулы бұрыш. Рөлдері: «үйретілетін» — модель салмағы, оны "
                  "оңтайландырғыш таңдайды; «кіріс» — деректерден алынған белгі (мысалы, Iris-тегі күлте ұзындығы), ол "
                  "қойылады, бірақ үйретілмейді; «тұрақты» — бекітілген сан. Параметрлер мен олардың мәндері «Схема "
                  "параметрлері» панелінде. Өрнектерде сандар, параметр аттары, pi, e, + − * / ** және sin cos tan sqrt "
                  "exp abs функциялары рұқсат етілген.",
        },
    ),
    Entry(
        "templates",
        ("шаблон", "template", "слой", "layer", "повтор", "repeat", "анзац", "ansatz", "realamplitudes", "embedding",
         "qml", "машинн", "machine learn", "қабат", "кодирован", "encod", "featuremap"),
        {"ru": "Шаблоны и повтор слоя (QML)", "en": "Templates and Repeat layer (QML)", "kk": "Шаблондар және қабатты қайталау (QML)"},
        {
            "ru": "Шаблоны в «Палитре» — готовые блоки квантового машинного обучения, как слои в Keras: кодирование данных "
                  "(AngleEmbedding, ZZFeatureMap) и обучаемые слои (RealAmplitudes и другие). Шаблон занимает провода от "
                  "выбранного до последнего. Чтобы сделать несколько слоёв, выделите колонки слоя (клик и Shift+клик по "
                  "номерам колонок над сеткой) и нажмите «Повторить слой»: обучаемые параметры получат новые имена, "
                  "а входные останутся общими.",
            "en": "Templates in the Palette are ready-made quantum machine learning blocks, like layers in Keras: data "
                  "encoding (AngleEmbedding, ZZFeatureMap) and trainable layers (RealAmplitudes and others). A template "
                  "spans from the chosen wire to the last one. To get several layers, select the layer's columns (click "
                  "and Shift+click the column numbers above the grid) and press Repeat layer: trainable parameters get new "
                  "names, while input parameters stay shared.",
            "kk": "«Палитрадағы» шаблондар — кванттық машиналық оқытудың дайын блоктары, Keras-тегі қабаттар сияқты: "
                  "деректерді кодтау (AngleEmbedding, ZZFeatureMap) және үйретілетін қабаттар (RealAmplitudes және т.б.). "
                  "Шаблон таңдалған сымнан соңғысына дейін орналасады. Бірнеше қабат жасау үшін қабат бағандарын "
                  "белгілеңіз (тор үстіндегі баған нөмірлеріне шерту және Shift+шерту) да, «Қабатты қайталау» басыңыз: "
                  "үйретілетін параметрлер жаңа ат алады, ал кіріс параметрлері ортақ қалады.",
        },
    ),
    Entry(
        "editing",
        ("палитр", "palette", "перетащ", "перетаск", "drag", "удал", "delete", "remove", "добав", "add", "поставит",
         "place", "отмен", "undo", "сжат", "compact", "сүйре", "жою", "колонк", "column"),
        {"ru": "Как собирать схему в редакторе", "en": "How to build a circuit", "kk": "Редакторда схеманы қалай құрастыру"},
        {
            "ru": "Чтобы поставить гейт, перетащите его из «Палитры» на провод или кликните по гейту в палитре, а затем по "
                  "клетке сетки. Если клетка занята, редактор сам вставит новую колонку. Чтобы удалить гейт, вынесите его "
                  "за пределы сетки или выделите и нажмите Delete. Ctrl+Z — отменить, Ctrl+Shift+Z — повторить, «Сжать» "
                  "убирает пустые колонки и сдвигает гейты влево.",
            "en": "To place a gate, drag it from the Palette onto a wire, or click the gate in the palette and then a grid "
                  "cell. If the cell is taken, the composer inserts a new column for you. To delete a gate, drag it off "
                  "the grid or select it and press Delete. Ctrl+Z undoes, Ctrl+Shift+Z redoes, and Compact removes empty "
                  "columns and shifts gates left.",
            "kk": "Гейт қою үшін оны «Палитрадан» сымға сүйреңіз немесе палитрадағы гейтті, содан кейін тордың ұяшығын "
                  "шертіңіз. Ұяшық бос болмаса, редактор жаңа бағанды өзі қосады. Гейтті жою үшін оны тордан тыс "
                  "шығарыңыз немесе белгілеп, Delete басыңыз. Ctrl+Z — болдырмау, Ctrl+Shift+Z — қайталау, «Ықшамдау» бос "
                  "бағандарды алып, гейттерді солға жылжытады.",
        },
    ),
    Entry(
        "properties",
        ("свойств", "properties", "property", "қасиет", "выбранн", "selected", "таңдалған"),
        {"ru": "Панель «Свойства гейта»", "en": "The Gate properties panel", "kk": "«Гейт қасиеттері» панелі"},
        {
            "ru": "Панель «Свойства гейта» показывает гейт, выбранный кликом на сетке: его колонку, провода управления и "
                  "цели (их можно сменить в выпадающих списках) и параметры-углы. Угол задаётся числом, именем параметра "
                  "или выражением; под полем видно вычисленное значение или ошибка, а гейт с ошибкой подсвечивается красным "
                  "и схему нельзя запустить. Кнопка «Удалить гейт» удаляет его.",
            "en": "The Gate properties panel shows the gate you clicked on the grid: its column, its control and target "
                  "wires (change them in the drop-downs) and its angle parameters. Enter an angle as a number, a parameter "
                  "name or an expression; the computed value or an error appears below the field, a gate with an error is "
                  "outlined in red, and the circuit can't be run until it's fixed. Delete gate removes it.",
            "kk": "«Гейт қасиеттері» панелі тордан шертіп таңдалған гейтті көрсетеді: оның бағанын, басқару және нысана "
                  "сымдарын (оларды ашылмалы тізімдерде ауыстыруға болады) және бұрыш параметрлерін. Бұрыш санмен, параметр "
                  "атымен немесе өрнекпен беріледі; өріс астында есептелген мән немесе қате көрінеді, қатесі бар гейт "
                  "қызылмен белгіленеді және схеманы іске қосу мүмкін емес. «Гейтті жою» батырмасы оны жояды.",
        },
    ),
    Entry(
        "results",
        ("вкладк", "tab", "қойынды", "результат", "result", "нәтиже", "читать", "read", "оқу", "отчёт", "отчет", "report"),
        {"ru": "Как читать вкладку «Результат»", "en": "How to read the Result tab", "kk": "«Нәтиже» қойындысын қалай оқу"},
        {
            "ru": "Вкладка «Результат» внизу редактора открывается после запуска. Сверху — статус задачи и бэкенд. Дальше: "
                  "гистограмма — доля каждого исхода измерений (строки читаются справа налево, правый символ — c[0]); "
                  "сферы Блоха — состояние каждого кубита; «Вектор состояния» — амплитуды и фазы (только на симуляторе); "
                  "«Отчёт о транспиляции» — как изменилась схема перед запуском. Внизу указан seed — с ним запуск можно "
                  "повторить точь-в-точь.",
            "en": "The Result tab at the bottom of the composer opens after a run. At the top are the job status and the "
                  "backend. Then come the histogram (the share of each measurement outcome; strings are read right to left, "
                  "the rightmost character is c[0]), the Bloch spheres (each qubit's state), the Statevector (amplitudes and "
                  "phases, simulator only) and the Transpilation report (how the circuit changed before running). The seed "
                  "at the bottom lets you repeat the run exactly.",
            "kk": "Редактордың төменгі жағындағы «Нәтиже» қойындысы іске қосқаннан кейін ашылады. Жоғарыда — тапсырма "
                  "күйі мен бэкенд. Одан әрі: гистограмма — әр өлшеу нәтижесінің үлесі (жолдар оңнан солға оқылады, ең оң "
                  "таңба — c[0]); Блох сфералары — әр кубиттің күйі; «Күй векторы» — амплитудалар мен фазалар (тек "
                  "симуляторда); «Транспиляция есебі» — іске қосар алдында схеманың қалай өзгергені. Төменде seed "
                  "көрсетілген — онымен іске қосуды дәл қайталауға болады.",
        },
    ),
    Entry(
        "run",
        ("запуст", "запуск", "run", "seed", "сид", "іске қосу", "автовыбор", "auto"),
        {"ru": "Панель «Запуск»", "en": "The Run panel", "kk": "«Іске қосу» панелі"},
        {
            "ru": "В панели «Запуск» выбирают бэкенд (симулятор или прибор; «Автовыбор» сам выбирает CPU или GPU по числу "
                  "кубитов), метод симуляции, число shots, уровень оптимизации транспилятора и seed. Seed фиксирует "
                  "случайность: с тем же seed повторный запуск даст тот же результат. Кнопка «Запустить» отправляет задачу "
                  "в очередь; если задача нарушает квоту или не помещается в память, причина видна сразу.",
            "en": "In the Run panel you choose the backend (a simulator or a device; Automatic picks CPU or GPU by qubit "
                  "count), the simulation method, the number of shots, the transpiler optimization level and the seed. "
                  "The seed fixes the randomness: rerunning with the same seed gives the same result. Run sends the job "
                  "to the queue; if it breaks a quota or won't fit in memory, you see why right away.",
            "kk": "«Іске қосу» панелінде бэкенд (симулятор немесе құрылғы; «Автотаңдау» кубит санына қарай CPU не GPU-ды "
                  "өзі таңдайды), модельдеу әдісі, shots саны, транспилятордың оңтайландыру деңгейі және seed таңдалады. "
                  "Seed кездейсоқтықты бекітеді: сол seed-пен қайта іске қосу сол нәтижені береді. «Іске қосу» батырмасы "
                  "тапсырманы кезекке жібереді; тапсырма квотаны бұзса немесе жадыға сыймаса, себебі бірден көрінеді.",
        },
    ),
    Entry(
        "noise",
        ("шум", "модель шума", "noise", "noise model", "шу моделі", "noisy", "nisq", "декогерен", "decoheren", "деполяриз", "depolariz", "считыван", "readout",
         "=шу", "шуы", "шулы", "шумен", "шусыз"),
        {"ru": "Шум и модель шума", "en": "Noise and the noise model", "kk": "Шу және шу моделі"},
        {
            "ru": "Шум — это ошибки реального прибора: гейты выполняются неточно, а при считывании 0 иногда читается как 1. "
                  "Поэтому у схемы Белла на приборе появляются «невозможные» 01 и 10. В панели «Запуск» для симуляторов "
                  "Qiskit Aer можно включить шум: «Типичный NISQ-прибор» или свои значения — ошибку однокубитных гейтов, "
                  "CX и считывания в процентах. Шум меняет только гистограмму; сферы Блоха и вектор состояния по-прежнему "
                  "показывают идеальное состояние. Сравните запуск с шумом и без — так видно, сколько точности теряет "
                  "схема на настоящем приборе.",
            "en": "Noise is the errors of a real device: gates are applied imprecisely, and a 0 is sometimes read out as a 1. "
                  "That is why a Bell circuit on a device also shows the “impossible” 01 and 10. In the Run panel you can "
                  "turn on noise for Qiskit Aer simulators: “Typical NISQ device” or your own values — the error of "
                  "single-qubit gates, CX and readout in percent. Noise only changes the histogram; the Bloch spheres and "
                  "the statevector still show the ideal state. Compare runs with and without noise to see how much "
                  "accuracy the circuit loses on real hardware.",
            "kk": "Шу — нақты құрылғының қателері: гейттер дәл орындалмайды, ал оқу кезінде 0 кейде 1 болып оқылады. "
                  "Сондықтан құрылғыдағы Белл схемасында «мүмкін емес» 01 мен 10 пайда болады. «Іске қосу» панелінде "
                  "Qiskit Aer симуляторлары үшін шуды қосуға болады: «Әдеттегі NISQ-құрылғы» немесе өз мәндеріңіз — бір "
                  "кубиттік гейттердің, CX-тің және оқудың қатесі пайызбен. Шу тек гистограмманы өзгертеді; Блох сфералары "
                  "мен күй векторы бұрынғыдай идеал күйді көрсетеді. Шумен және шусыз іске қосуды салыстырыңыз — схема "
                  "нақты құрылғыда қаншалық дәлдігін жоғалтатыны көрінеді.",
        },
    ),
    Entry(
        "backends",
        ("бэкенд", "backend", "aer", "lightning", "pennylane", "gpu", "cpu", "видеокарт", "очеред", "queue", "кезек",
         "quantum inspire"),
        {"ru": "Бэкенды", "en": "Backends", "kk": "Бэкендтер"},
        {
            "ru": "Бэкенд — то, на чём считается схема. Qiskit Aer и PennyLane Lightning — симуляторы на процессоре, а на "
                  "кластере — и на видеокарте. SpinQ — реальные ЯМР-приборы лаборатории. Quantum Inspire — облачный "
                  "квантовый компьютер (пока не подключён). Статус и длина очереди видны на странице «Бэкенды» и в "
                  "«Кабинете».",
            "en": "A backend is what runs the circuit. Qiskit Aer and PennyLane Lightning are simulators on the CPU (and on "
                  "the GPU in the cluster). SpinQ are the lab's real NMR devices. Quantum Inspire is a cloud quantum "
                  "computer (not connected yet). Status and queue length are shown on the Backends page and on the "
                  "Dashboard.",
            "kk": "Бэкенд — схема есептелетін орын. Qiskit Aer және PennyLane Lightning — процессордағы (кластерде — "
                  "бейнекартадағы да) симуляторлар. SpinQ — зертхананың нақты ЯМР құрылғылары. Quantum Inspire — бұлттық "
                  "кванттық компьютер (әзірге қосылмаған). Күйі мен кезек ұзындығы «Бэкендтер» бетінде және «Кабинетте» "
                  "көрінеді.",
        },
    ),
    Entry(
        "jobs",
        ("задач", "job", "статус", "status", "отклон", "reject", "failed", "ошибк", "error", "тапсырма", "қате",
         "готов", "done"),
        {"ru": "Задачи и их статусы", "en": "Jobs and statuses", "kk": "Тапсырмалар және күйлері"},
        {
            "ru": "Каждый запуск — задача со статусом: «проверка» → «в очереди» → «транспиляция» → «выполняется» → "
                  "«готово». «Отклонена» значит, что задача не прошла проверку до очереди (квота, память, неподходящий "
                  "бэкенд) — причина пишется текстом. «Ошибка» — сбой во время выполнения. Все задачи — на странице "
                  "«Задачи».",
            "en": "Every run is a job with a status: validating → queued → transpiling → running → done. “Rejected” means "
                  "the job failed the checks before the queue (quota, memory, unsuitable backend), and the reason is "
                  "shown as text. “Failed” means something went wrong while running. All jobs are on the Jobs page.",
            "kk": "Әр іске қосу — күйі бар тапсырма: «тексерілуде» → «кезекте» → «транспиляция» → «орындалуда» → "
                  "«дайын». «Қабылданбады» — тапсырма кезекке дейінгі тексеруден өтпеді (квота, жады, сәйкес емес бэкенд), "
                  "себебі мәтінмен жазылады. «Қате» — орындау кезіндегі ақау. Барлық тапсырма — «Тапсырмалар» бетінде.",
        },
    ),
    Entry(
        "quotas",
        ("квот", "quota", "лимит", "limit", "роль", "role", "сколько задач", "рөл", "шект"),
        {"ru": "Квоты и лимиты", "en": "Quotas and limits", "kk": "Квоталар мен шектеулер"},
        {
            "ru": "Квоты зависят от роли: гостю доступно до 8 кубитов, 1024 shots, 20 задач в сутки и 1 задача "
                  "одновременно; исследователю — намного больше, эту роль выдаёт администратор. Сутки считаются скользящим окном 24 часа. Свои лимиты и расход "
                  "видны в «Кабинете», изменить их может администратор.",
            "en": "Quotas depend on your role: a guest gets up to 8 qubits, 1024 shots, 20 jobs a day and 1 concurrent "
                  "job; a researcher, a role granted by an administrator, gets much more. A “day” is a rolling 24-hour window. Your limits and usage are on the "
                  "Dashboard, and an administrator can change them.",
            "kk": "Квоталар рөлге байланысты: қонаққа 8 кубитке дейін, 1024 shots, тәулігіне 20 тапсырма және бір "
                  "мезгілде 1 тапсырма қолжетімді; зерттеушіге — әлдеқайда көп, бұл рөлді әкімші береді. Тәулік 24 сағаттық жылжымалы тереземен "
                  "есептеледі. Өз шектеулеріңіз бен шығыныңыз «Кабинетте» көрінеді, оларды әкімші өзгерте алады.",
        },
    ),
    Entry(
        "code",
        ("код", "code", "qasm", "qiskit", "python", "импорт", "import", "экспорт", "export", "png", "svg", "картинк",
         "image", "сурет"),
        {"ru": "Код схемы, импорт и экспорт", "en": "Circuit code, import and export", "kk": "Схема коды, импорт және экспорт"},
        {
            "ru": "Вкладки OpenQASM 3, Qiskit и PennyLane внизу показывают код схемы и обновляются при каждом изменении — "
                  "его можно скопировать и запустить в Python. Кнопка «Импорт QASM» загружает схему из кода OpenQASM 2/3 и "
                  "сама раскладывает её по сетке. «Экспорт…» сохраняет картинку схемы в SVG или PNG.",
            "en": "The OpenQASM 3, Qiskit and PennyLane tabs at the bottom show the circuit's code and update on every "
                  "change; you can copy it and run it in Python. Import QASM loads a circuit from OpenQASM 2/3 code and lays "
                  "it out on the grid. Export… saves a picture of the circuit as SVG or PNG.",
            "kk": "Төмендегі OpenQASM 3, Qiskit және PennyLane қойындылары схема кодын көрсетеді және әр өзгерісте "
                  "жаңарады — оны көшіріп, Python-да іске қосуға болады. «QASM импорттау» батырмасы схеманы OpenQASM 2/3 "
                  "кодынан жүктеп, торға өзі орналастырады. «Экспорт…» схема суретін SVG не PNG ретінде сақтайды.",
        },
    ),
    Entry(
        "utility",
        ("барьер", "barrier", "reset", "сброс", "тосқауыл"),
        {"ru": "Barrier и Reset", "en": "Barrier and Reset", "kk": "Barrier және Reset"},
        {
            "ru": "Barrier (║) — разделитель: запрещает транспилятору переставлять гейты через него и визуально отделяет "
                  "слои. Reset (|0⟩) сбрасывает кубит в |0⟩ посреди схемы; такие схемы умеет считать только Qiskit Aer.",
            "en": "Barrier (║) is a separator: the transpiler won't move gates across it, and it visually separates layers. "
                  "Reset (|0⟩) puts a qubit back into |0⟩ mid-circuit; only Qiskit Aer can run such circuits.",
            "kk": "Barrier (║) — бөлгіш: транспилятор гейттерді ол арқылы ауыстырмайды, ол қабаттарды көрнекі бөледі. "
                  "Reset (|0⟩) кубитті схеманың ортасында |0⟩ күйіне қайтарады; мұндай схемаларды тек Qiskit Aer есептей "
                  "алады.",
        },
    ),
)

BY_ID = {e.id: e for e in ENTRIES}

_WORD = re.compile(r"[\w⁰-⁹^]+", re.UNICODE)


def _score(entry: Entry, text: str, words: list[str]) -> float:
    score = 0.0
    for kw in entry.keywords:
        if kw.startswith("="):
            score += 3 * words.count(kw[1:])
        elif kw.startswith("~"):
            score += 0.5 * sum(1 for w in words if w.startswith(kw[1:]))
        elif " " in kw:
            score += 3 if kw in text else 0
        else:
            score += sum(2 if w == kw else 1 for w in words if w.startswith(kw))
    return score


def search(question: str, limit: int = 3) -> list[Entry]:
    """Статьи справочника, подходящие к вопросу, лучшие первыми."""
    text = question.lower().replace("ё", "е")
    words = _WORD.findall(text)
    ranked = sorted(((_score(e, text, words), i, e) for i, e in enumerate(ENTRIES)), key=lambda x: (-x[0], x[1]))
    return [e for s, _, e in ranked if s > 0][:limit]


def as_reference(lang: str = "ru") -> str:
    """Весь справочник одним текстом — для системного промпта модели."""
    return "\n\n".join(f"### {e.title[lang]}\n{e.text[lang]}" for e in ENTRIES)


# Короткие пояснения к гейтам — для «Объясни мою схему».
GATE_HINTS: dict[str, dict[str, str]] = {
    "i": {"ru": "ничего не делает (тождественный гейт)", "en": "does nothing (identity)", "kk": "ештеңе істемейді (тепе-тең гейт)"},
    "x": {"ru": "переворачивает кубит: |0⟩ ↔ |1⟩ (квантовое NOT)", "en": "flips the qubit: |0⟩ ↔ |1⟩ (quantum NOT)",
          "kk": "кубитті аударады: |0⟩ ↔ |1⟩ (кванттық NOT)"},
    "y": {"ru": "переворачивает кубит и меняет фазу", "en": "flips the qubit and changes the phase",
          "kk": "кубитті аударып, фазасын өзгертеді"},
    "z": {"ru": "меняет знак (фазу) у |1⟩, вероятности не меняет", "en": "flips the sign (phase) of |1⟩; probabilities stay the same",
          "kk": "|1⟩ таңбасын (фазасын) аударады, ықтималдықтар өзгермейді"},
    "h": {"ru": "создаёт суперпозицию 50/50", "en": "creates a 50/50 superposition", "kk": "50/50 суперпозиция жасайды"},
    "s": {"ru": "поворачивает фазу |1⟩ на 90°", "en": "rotates the phase of |1⟩ by 90°", "kk": "|1⟩ фазасын 90°-қа бұрады"},
    "sdg": {"ru": "поворачивает фазу |1⟩ на −90°", "en": "rotates the phase of |1⟩ by −90°", "kk": "|1⟩ фазасын −90°-қа бұрады"},
    "t": {"ru": "поворачивает фазу |1⟩ на 45°", "en": "rotates the phase of |1⟩ by 45°", "kk": "|1⟩ фазасын 45°-қа бұрады"},
    "tdg": {"ru": "поворачивает фазу |1⟩ на −45°", "en": "rotates the phase of |1⟩ by −45°", "kk": "|1⟩ фазасын −45°-қа бұрады"},
    "sx": {"ru": "«половина» гейта X (√X)", "en": "“half” of the X gate (√X)", "kk": "X гейтінің «жартысы» (√X)"},
    "rx": {"ru": "поворот вокруг оси X на угол θ", "en": "rotation about the X axis by θ", "kk": "X осі бойымен θ бұрышқа бұру"},
    "ry": {"ru": "поворот вокруг оси Y на угол θ", "en": "rotation about the Y axis by θ", "kk": "Y осі бойымен θ бұрышқа бұру"},
    "rz": {"ru": "поворот вокруг оси Z на угол θ (меняет фазу)", "en": "rotation about the Z axis by θ (changes the phase)",
           "kk": "Z осі бойымен θ бұрышқа бұру (фазаны өзгертеді)"},
    "p": {"ru": "сдвиг фазы |1⟩ на угол φ", "en": "shifts the phase of |1⟩ by φ", "kk": "|1⟩ фазасын φ бұрышқа жылжытады"},
    "u": {"ru": "произвольный поворот одного кубита (три угла)", "en": "a general single-qubit rotation (three angles)",
          "kk": "бір кубиттің кез келген бұрылысы (үш бұрыш)"},
    "cx": {"ru": "если управляющий кубит = 1, переворачивает целевой", "en": "flips the target if the control is 1",
           "kk": "басқарушы кубит = 1 болса, нысананы аударады"},
    "cy": {"ru": "если управляющий = 1, применяет Y к целевому", "en": "applies Y to the target if the control is 1",
           "kk": "басқарушы = 1 болса, нысанаға Y қолданады"},
    "cz": {"ru": "меняет знак, когда оба кубита = 1", "en": "flips the sign when both qubits are 1",
           "kk": "екі кубит те = 1 болғанда таңбаны аударады"},
    "ch": {"ru": "если управляющий = 1, применяет H к целевому", "en": "applies H to the target if the control is 1",
           "kk": "басқарушы = 1 болса, нысанаға H қолданады"},
    "swap": {"ru": "меняет два кубита местами", "en": "swaps two qubits", "kk": "екі кубиттің орнын ауыстырады"},
    "iswap": {"ru": "меняет кубиты местами с фазой i", "en": "swaps the qubits with a phase of i", "kk": "кубиттерді i фазасымен ауыстырады"},
    "crx": {"ru": "поворот RX целевого, если управляющий = 1", "en": "RX on the target if the control is 1",
            "kk": "басқарушы = 1 болса, нысанаға RX"},
    "cry": {"ru": "поворот RY целевого, если управляющий = 1", "en": "RY on the target if the control is 1",
            "kk": "басқарушы = 1 болса, нысанаға RY"},
    "crz": {"ru": "поворот RZ целевого, если управляющий = 1", "en": "RZ on the target if the control is 1",
            "kk": "басқарушы = 1 болса, нысанаға RZ"},
    "cp": {"ru": "сдвиг фазы, когда оба кубита = 1", "en": "a phase shift when both qubits are 1",
           "kk": "екі кубит те = 1 болғанда фазаны жылжытады"},
    "rxx": {"ru": "совместный поворот двух кубитов (XX)", "en": "a joint rotation of two qubits (XX)", "kk": "екі кубиттің бірлескен бұрылысы (XX)"},
    "ryy": {"ru": "совместный поворот двух кубитов (YY)", "en": "a joint rotation of two qubits (YY)", "kk": "екі кубиттің бірлескен бұрылысы (YY)"},
    "rzz": {"ru": "совместный поворот двух кубитов (ZZ)", "en": "a joint rotation of two qubits (ZZ)", "kk": "екі кубиттің бірлескен бұрылысы (ZZ)"},
    "ccx": {"ru": "Тоффоли: переворачивает целевой, если оба управляющих = 1",
            "en": "Toffoli: flips the target if both controls are 1",
            "kk": "Тоффоли: екі басқарушы да = 1 болса, нысананы аударады"},
    "cswap": {"ru": "Фредкин: меняет два кубита местами, если управляющий = 1",
              "en": "Fredkin: swaps two qubits if the control is 1",
              "kk": "Фредкин: басқарушы = 1 болса, екі кубиттің орнын ауыстырады"},
    "measure": {"ru": "измеряет кубит в классический бит", "en": "measures the qubit into a classical bit",
                "kk": "кубитті классикалық битке өлшейді"},
    "reset": {"ru": "сбрасывает кубит в |0⟩", "en": "resets the qubit to |0⟩", "kk": "кубитті |0⟩ күйіне қайтарады"},
    "barrier": {"ru": "разделитель слоёв", "en": "a layer separator", "kk": "қабаттар бөлгіші"},
}
