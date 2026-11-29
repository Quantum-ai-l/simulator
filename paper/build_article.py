"""Сборка статьи о QPlatform (IMRaD, ссылки IEEE) в paper/qplatform-article.docx.
Запуск из папки paper/: python build_article.py (нужен пакет python-docx)."""
import re
from pathlib import Path

from docx import Document
from docx.enum.table import WD_TABLE_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH, WD_LINE_SPACING
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Cm, Pt, RGBColor

ROOT = Path(__file__).parent
OUT = ROOT / "qplatform-article.docx"
J = WD_ALIGN_PARAGRAPH.JUSTIFY
C = WD_ALIGN_PARAGRAPH.CENTER
L = WD_ALIGN_PARAGRAPH.LEFT

TITLE = ("A WEB PLATFORM FOR EXECUTING QUANTUM ALGORITHMS ON DESKTOP NMR QUANTUM COMPUTERS "
         "AND GPU SIMULATORS IN A TEACHING LABORATORY")

ABSTRACT = (
    "Desktop nuclear magnetic resonance (NMR) quantum computers make it possible to run real quantum circuits "
    "in a teaching laboratory without cryogenic equipment, but each device is controlled only from the "
    "computer attached to it, so one student at a time can use it and there is no queue, job history or "
    "network access. Public quantum clouds do not connect a laboratory's own devices and keep student data "
    "outside the institution. This paper presents an open web platform that gives students browser access to "
    "the laboratory's NMR devices and to CPU and GPU state-vector simulators through a single visual circuit "
    "editor and a REST API. Circuits are stored in a compact JSON intermediate representation that is "
    "translated to OpenQASM 3 and Qiskit, compiled for the target and executed by an adapter. Every job is "
    "checked against the resources of the target before it enters the queue, and a run on a device is paired "
    "with an ideal simulation whose distance to the measured distribution is reported to the user. The "
    "platform was evaluated in five experiments. A 16 GB consumer GPU simulated up to 29 qubits and was 5.0–5.6 "
    "times faster than the CPU on 26–28 qubits with Qiskit Aer. Admission checks rejected infeasible jobs in "
    "3–14 ms with an explained error code. A load test with 50 simultaneous virtual students first exposed a "
    "rate-limiting defect that rejected 1199 requests; after the fix the platform served the same load with no "
    "rejections and a 95th-percentile response time of 18 ms. Deployment from scratch took about 20 minutes. "
    "The results show that a single server with a consumer GPU is sufficient to serve a class and that the "
    "proposed design can be reproduced by other teaching laboratories.")

KEYWORDS = ("quantum computing, NMR quantum computer, quantum cloud, GPU simulation, intermediate "
            "representation, job scheduling, quantum education")

# Основной текст: ("h1", "1. Introduction"), ("h2", "2.1. ..."), ("p", "..."), ("table", caption, rows)
BODY = [
    ("h1", "1. Introduction"),
    ("p", "Quantum computers of the noisy intermediate-scale quantum (NISQ) era remain small and error-prone "
          "devices [1], yet they already change how computer science is taught: students are expected not only "
          "to learn the formalism of qubits and gates but also to build circuits, run them on hardware and "
          "interpret noisy results. Cloud access has become the standard way to provide such practice. It "
          "removes the need to host and maintain the hardware, and over the last years it has developed into a "
          "separate research area with its own service models, resource management problems and security "
          "concerns [2, 3]."),
    ("p", "Commercial clouds and aggregators give a single programming interface to processors of different "
          "vendors [4, 5]. For a teaching laboratory they have three drawbacks. First, they do not connect the "
          "laboratory's own devices. Second, they require payment from abroad and are subject to the export "
          "rules of the provider's country, and the data and work of students are stored outside the "
          "institution. Third, their interfaces and documentation are mostly in English, while students may "
          "prefer to work in their native language."),
    ("p", "At the same time small quantum devices that do not need cryogenic equipment have appeared. Desktop "
          "NMR quantum computers operate at room temperature with permanent magnets and are positioned as "
          "inexpensive, maintenance-free devices for school and university education [6, 7]. They are, however, "
          "designed as stand-alone instruments: the control program runs on a computer attached to the device, "
          "experiments are started manually, and only one user can work at a time. A laboratory that owns "
          "several such devices therefore cannot give a whole class access to them without additional software."),
    ("p", "Cloud access to an NMR device has been demonstrated before: the NMRCloudQ service queued user jobs "
          "to a research spectrometer and returned, together with the measured result, simulations of the "
          "ideal circuit and of the control pulses [8]. Research middleware for orchestrating quantum and "
          "classical resources is also well developed [9 – 12], but it targets computing centres and public "
          "clouds rather than a teaching laboratory with its own desktop devices. The comparison of a device "
          "with its model is studied mainly to validate noise models [13], and the interpretation of the "
          "difference is left to the user."),
    ("p", "The aim of this work is to design and evaluate a web platform that executes quantum algorithms on a "
          "laboratory's desktop NMR quantum computers and on CPU and GPU simulators with a single point of "
          "access for students. The contributions are as follows:"),
    ("list", [
        "a compact JSON intermediate representation of a quantum circuit that is executed without changes on "
        "NMR devices and on CPU and GPU simulators, with a resource check before a job enters the queue;",
        "an architecture in which devices without a network interface are connected through a pull agent on "
        "their control computer and become a shared resource with a queue, roles and quotas;",
        "automatic pairing of every device run with an ideal simulation and a quantitative measure of their "
        "difference shown to the student;",
        "an experimental evaluation of simulation limits on a consumer GPU, compilation, admission checks, "
        "behaviour under the load of a class and deployment effort.",
    ]),
    ("p", "The rest of the paper is organised as follows. Section 2 describes the requirements, architecture and "
          "experimental methods. Section 3 presents the results of the experiments. Section 4 discusses the "
          "results and limitations, and Section 5 concludes the paper."),

    ("h1", "2. Materials and Methods"),
    ("h2", "2.1. Requirements"),
    ("p", "The requirements were taken from the technical specification of the laboratory and refined after a "
          "review of existing platforms. The platform must (i) accept circuits from a visual editor and from a "
          "programming interface; (ii) execute them on the laboratory's two- and three-qubit NMR devices and on "
          "state-vector simulators on the CPU and GPU; (iii) show the result as a histogram, a state vector and "
          "Bloch spheres; (iv) separate guests, students, teachers and administrators with roles and quotas; "
          "(v) reject a job that cannot be executed before it occupies a queue; (vi) provide the interface and "
          "error messages in Kazakh, Russian and English; (vii) keep all data on the institution's server. "
          "Non-functional requirements include simulation of up to 30 qubits on a GPU with 32 GB of memory and "
          "service of a class of at least 25 students."),
    ("h2", "2.2. Architecture"),
    ("p", "The platform follows a layered client–server architecture (Table 1). The web client is a single-page "
          "React application with a drag-and-drop circuit editor. The server is a FastAPI application that "
          "authenticates users, validates circuits, stores jobs in PostgreSQL through SQLAlchemy and places them "
          "into Redis queues. Celery workers execute jobs: separate queues are used for CPU simulation, GPU "
          "simulation and each device, so that a long GPU job never blocks short CPU jobs. An nginx reverse "
          "proxy serves the client, terminates HTTP connections and limits the request rate. All components run "
          "in Docker containers on a single server; the GPU worker runs on the same machine through the Windows "
          "Subsystem for Linux with CUDA."),
    ("table", "Table 1. Components of the platform", [
        ["Layer", "Technology", "Responsibility"],
        ["Client", "React, i18next", "circuit editor, results, three interface languages"],
        ["Gateway", "nginx", "static files, reverse proxy, rate limits"],
        ["API", "FastAPI, Pydantic", "authentication, validation, admission checks, job records"],
        ["Storage", "PostgreSQL, Alembic", "users, roles, quotas, circuits, jobs, results"],
        ["Queues", "Redis, Celery", "separate queues for CPU, GPU and every device"],
        ["Execution", "Qiskit Aer, PennyLane Lightning", "state-vector simulation on CPU and GPU"],
        ["Devices", "pull agent", "execution on desktop NMR devices, ideal twin run"],
    ]),
    ("h2", "2.3. Circuit Representation and Compilation"),
    ("p", "Multi-level intermediate representations based on MLIR and QIR are being developed for hybrid "
          "programs with classical control [14 – 16], but they require a dedicated compiler infrastructure. "
          "Circuits built in a teaching editor have no classical control flow, so the platform uses a simpler "
          "format. A circuit is a JSON document with the number of qubits, the number of shots and an ordered "
          "list of operations, each with a gate name, target qubits and optional parameters. The schema is "
          "validated by Pydantic on every request, and unused wires are removed before execution. The "
          "representation is translated into OpenQASM 3 [17] for export and into a Qiskit circuit [18] for "
          "execution; compilation for a device uses the Qiskit transpiler with optimisation level 3 and the "
          "basis gates and coupling map of the target."),
    ("h2", "2.4. Admission Checks"),
    ("p", "The memory needed by a state-vector simulator doubles with every qubit: a vector of n qubits in "
          "complex128 precision occupies"),
    ("eq", "M(n) = 16 · 2ⁿ bytes,", "(1)"),
    ("p_noindent", "so a 29-qubit circuit needs 8 GiB and a 30-qubit circuit 16 GiB. A job that does not fit into "
                   "memory would occupy a queue and then crash a worker. Therefore every adapter implements a "
                   "check that runs when the job is submitted: the simulator compares Equation (1), multiplied by "
                   "a coefficient measured for the particular library, with the memory available to it; a device "
                   "compares the width of the circuit with its number of qubits and the gates with its basis. A "
                   "job that fails the check is rejected with an error code and parameters, for example "
                   "MEMORY_LIMIT with the required and available memory, and the client shows the explanation in "
                   "the language of the user. Role and quota checks are applied at the same step."),
    ("h2", "2.5. Device Agents and Ideal Twin"),
    ("p", "The desktop NMR devices have no network interface for running jobs. A small agent is installed on the "
          "control computer of every device. It periodically requests the next job from the server over HTTPS "
          "(pull model), so the device needs no open inbound ports, converts the circuit into the format of the "
          "device software, starts the experiment and returns the probabilities of the basis states. The server "
          "checks the width and the bit order of the returned result, because an error in the qubit order would "
          "silently make every comparison meaningless."),
    ("p", "When a job is sent to a device, the server creates a second job with the same circuit, the same "
          "number of shots and the same seed on an ideal simulator. The client draws both distributions on one "
          "histogram and reports two measures of their difference, the total variation distance"),
    ("eq", "TVD(p, q) = ½ Σₓ |p(x) − q(x)|,", "(2)"),
    ("p_noindent", "and the Hellinger fidelity"),
    ("eq", "F_H(p, q) = (Σₓ √(p(x) q(x)))²,", "(3)"),
    ("p_noindent", "where p and q are the measured and ideal distributions over the basis states x. A built-in "
                   "assistant explains to a beginner which part of the difference may be caused by noise, by "
                   "compilation or by the statistical spread of a finite number of shots."),
    ("h2", "2.6. Job Life Cycle and Visual Editor"),
    ("p", "A job passes through a fixed sequence of states: created, validating, queued, transpiling, running "
          "and completed; a job can also end as rejected, failed or timed out. Validation includes the schema "
          "check, the removal of unused wires, the role and quota checks and the admission check of the target "
          "adapter described in Section 2.4. A job that fails any of them is marked as rejected and never "
          "reaches a queue; only a job that passes all of them is sent to the queue of its target. A worker "
          "takes the job, compiles the circuit, executes it with the seed stored in the "
          "record and writes the counts, the state vector for small circuits and the execution time. Because "
          "the seed is stored, any simulated result can be reproduced exactly, which is useful when a teacher "
          "checks the work of a student. A failure inside a worker is stored as an error code with parameters in "
          "the same way as a rejection at admission, so the client explains both cases uniformly."),
    ("p", "The editor is designed for students who have never written quantum code. Gates are dragged from a "
          "palette onto qubit wires; the circuit is checked while it is being edited, so an invalid placement is "
          "highlighted immediately instead of being reported after submission. A live preview simulates small "
          "circuits directly in the browser and shows the probabilities and Bloch spheres after every change, "
          "and an execution cursor lets the student step through the circuit gate by gate. Templates of typical "
          "algorithms, such as the Bell state, the GHZ state, Grover's iteration and the quantum Fourier "
          "transform, can be opened and modified. The same circuit can be exported as OpenQASM 3 or as Python "
          "code for Qiskit, which connects the visual editor with the programming interface and lets advanced "
          "students continue in code."),
    ("h2", "2.7. Security and Localisation"),
    ("p", "Passwords are hashed with Argon2id, sessions use HTTP-only cookies, and the server never returns "
          "ready-made phrases, only error codes with parameters that the client translates. Brute-force attacks "
          "are limited twice: nginx limits the rate of login requests per address, and the server locks an "
          "account for five minutes after five wrong passwords. A device executes one job at a time, which "
          "excludes the crosstalk between users that has been shown on shared cloud processors [19]."),
    ("h2", "2.8. Experimental Setup"),
    ("p", "All experiments were run on one workstation with 32 GB of RAM and an NVIDIA GeForce RTX 4060 Ti GPU "
          "with 16 GB of memory, with Qiskit 2.5.2, Qiskit Aer 0.17.2 and PennyLane 0.45.1. Five experiments "
          "were carried out:"),
    ("list", [
        "E1, simulator performance: GHZ, QFT and random circuits of depth 20 with 10 to 29 qubits were executed "
        "through the platform adapters on Aer and Lightning on the CPU and GPU; run time and peak memory were "
        "measured;",
        "E3, compilation: ten typical circuits were transpiled at optimisation levels 0–3 for an unconstrained "
        "target, a linear chain and a heavy-hex lattice, and the number of two-qubit gates was counted;",
        "E4, admission checks: feasible and infeasible jobs were submitted through the real API as a guest, a "
        "student and an administrator, 20 requests per scenario, and the response and its latency were recorded;",
        "E5, load: virtual students logged in, submitted a GHZ circuit with 1024 shots, polled the result and "
        "listed their jobs at levels of 1, 10, 25 and 50 simultaneous users, 90 s per level, both directly to "
        "the API and through nginx; the experiment was repeated after a defect was fixed; deployment from a "
        "clean system was timed;",
        "E6, assistant: answers of the assistant to typical questions of beginners were evaluated.",
    ]),
    ("p", "An experiment on the NMR devices themselves (E2) is planned together with the laboratory staff and is "
          "not reported here."),

    ("h1", "3. Results"),
    ("h2", "3.1. Simulator Performance (E1)"),
    ("p", "Above 20 qubits the run time roughly doubled with every qubit, as follows from Equation (1). A 28-qubit "
          "QFT took 29.6 s on the CPU and 5.3 s on the GPU; at 29 qubits the GPU completed it in 11.2 s, while the "
          "CPU configuration no longer had enough memory. For small circuits the GPU was slower because its "
          "fixed overhead was about 0.02 s for Aer and 0.07 s for Lightning. The GPU speed-up of Aer reached "
          "5.0–5.6 times on 26–28 qubits and hardly depended on the circuit type, which is typical of "
          "memory-bound workloads. Lightning showed a larger speed-up, 6–7 times on QFT and up to 15.6 times on "
          "GHZ, but mainly because its CPU version was 2–9 times slower than Aer."),
    ("p", "Peak memory matched Equation (1) for three of the four simulators (Table 2). Lightning on the CPU "
          "used 2.76 times more memory while sampling measurements. This finding revealed a defect: the "
          "admission check had used the plain formula for this simulator, so a 29-qubit job passed the check "
          "and crashed the worker. The check now uses a coefficient of 3 for this simulator."),
    ("table", "Table 2. Peak memory for a 28-qubit GHZ circuit (Equation (1) gives 4096 MiB)", [
        ["Simulator", "Memory", "Peak, MiB", "Ratio To Formula"],
        ["Aer, CPU", "process RAM", "4096", "1.00"],
        ["Lightning, CPU", "process RAM", "11290", "2.76"],
        ["Aer, GPU", "GPU memory", "4126", "1.01"],
        ["Lightning, GPU", "GPU memory", "4134", "1.01"],
    ]),
    ("h2", "3.2. Compilation (E3)"),
    ("p", "Optimisation level had a strong effect on restricted topologies. On a linear chain an 8-qubit QFT "
          "contained 182 two-qubit gates at level 0 instead of 68 in the logical circuit and 91 at levels 2–3; on "
          "the heavy-hex lattice the number fell from 231.5 to 88 on average. Level 3 gave almost no further gain "
          "over level 2 but did not slow down the response either, which supports the use of level 3 by "
          "default for devices."),
    ("h2", "3.3. Admission Checks (E4)"),
    ("p", "Feasible jobs were accepted, and every infeasible job was rejected before entering the queue with the "
          "expected error code (Table 3). The median time of acceptance or rejection was 3–14 ms, negligible "
          "compared with the execution time of a job. A device job created its ideal twin at the same step."),
    ("table", "Table 3. Selected admission scenarios", [
        ["Scenario", "Response", "Median, ms"],
        ["Bell circuit on Aer CPU", "accepted", "6.4"],
        ["Bell circuit on an NMR device", "accepted, twin created", "6.5"],
        ["29-qubit GHZ on GPU (8 of 16 GiB)", "accepted", "7.5"],
        ["34-qubit GHZ on CPU (256 GiB needed)", "MEMORY_LIMIT", "12.5"],
        ["30-qubit GHZ on GPU (16 GiB needed, 14.4 available)", "MEMORY_LIMIT", "10.9"],
        ["Three qubits on a two-qubit device", "QUBIT_LIMIT", "10.8"],
        ["MPS method on GPU", "METHOD_UNSUPPORTED", "9.4"],
        ["Guest submits a GPU job", "ROLE_FORBIDDEN", "8.7"],
    ]),
    ("h2", "3.4. Load and Deployment (E5)"),
    ("p", "When the virtual students accessed the API directly, the 95th percentile of the response time stayed "
          "at 17–19 ms for 1 to 50 users without errors, and a job was completed in 0.72 s. Through nginx the "
          "first run revealed a defect (Table 4). All students of a class share one external address, and the "
          "rate limit intended against password guessing also covered ordinary requests. At 25 users nginx "
          "rejected 531 requests with status 429, 442 of them at login, and 18 of 25 students waited for login "
          "longer than 10 s; at 50 users 1199 requests were rejected. The limit was split: a strict per-address "
          "limit now applies only to login and registration, while the protection of individual accounts moved "
          "to the server-side lock described in Section 2.7. After the fix the platform served 50 users through "
          "nginx without rejections, with a 95th percentile of 18 ms and 722 completed jobs in 90 s."),
    ("table", "Table 4. Load through nginx before and after the fix", [
        ["Users", "Run", "Rejected (429)", "Waited For Login > 10 s", "Response p95, ms"],
        ["25", "before", "531", "18 of 25", "50"],
        ["25", "after", "0", "0", "19"],
        ["50", "before", "1199", "43 of 50", "53"],
        ["50", "after", "0", "0", "18"],
    ]),
    ("p", "Deployment on a clean Linux system with Docker took about 20 minutes, of which building and starting "
          "the containers took 1 min 38 s. The test also revealed that the migration service was not rebuilt by "
          "the usual command and applied an outdated database schema; the deployment instructions were corrected."),
    ("h2", "3.5. Assistant (E6)"),
    ("p", "In a preliminary automatic evaluation the built-in reference answered 90 % of typical beginner "
          "questions to the point, a local 8-billion-parameter language model 86 % and a small 3-billion-parameter "
          "model 72 %. The evaluation by two independent experts is in progress."),
    ("p", "In addition to the experiments, the platform is covered by 198 automated tests at three levels: "
          "server logic, client logic and scenarios in a real browser; eight of them run on a real GPU."),

    ("h1", "4. Discussion"),
    ("p", "The experiments show that a single server with a consumer GPU is enough to serve a class. Under the "
          "load of 50 simultaneous students the response time hardly changed, and the job time stayed at "
          "0.72 s, so the bottleneck of a teaching platform is not computation but configuration details such "
          "as rate limits. The defect found in E5 is instructive: a limit that is reasonable for one user "
          "becomes a denial of service when a whole classroom shares one address. Protection against password "
          "guessing should therefore be bound to accounts rather than to addresses."),
    ("p", "The GPU extends the simulation limit to 29 qubits on 16 GB of memory, one qubit short of the "
          "specification, which requires a card with 32 GB. The 5–6-fold speed-up of Aer agrees in order of "
          "magnitude with reports for data-centre GPUs [20, 21], although such coefficients depend strongly on "
          "the hardware and the baseline and cannot be compared directly. More important for a shared platform "
          "is that memory must be checked before a job is queued: E1 showed that the real consumption of a "
          "library may differ from the formula, and E4 showed that the check costs only milliseconds."),
    ("p", "Compared with research orchestration systems based on Kubernetes or HPC middleware [9 – 12], the "
          "platform is deliberately simple: one server, separate Celery queues and pull agents. This choice "
          "matches the scale of a teaching laboratory and keeps deployment within 20 minutes. Compared with "
          "NMRCloudQ [8], which also returned the ideal simulation, the platform computes the difference "
          "automatically for every run and helps the student interpret it."),
    ("p", "Several defects were found not by unit tests but by experiments in the real environment: the memory "
          "coefficient of a simulator in E1, the rate limit in E5 and the outdated database schema during "
          "deployment. Each of them passed the unit tests because the tests used the documented behaviour of a "
          "component, while the defect appeared only in the interaction of components under realistic "
          "conditions. For platforms of this kind it is therefore useful to treat experiments as a part of "
          "testing and to repeat them after every change of the environment, for example after a new GPU, a "
          "new library version or a new deployment procedure. Every defect found in this way was fixed together "
          "with an automated test that reproduces it."),
    ("p", "The design is also transferable. The platform does not depend on a particular device vendor: a new "
          "device requires only an agent that converts the JSON representation into the format of its control "
          "software and returns the probabilities of the basis states. A new simulator requires an adapter with "
          "an execution method and an admission check. Other teaching laboratories with desktop devices or only "
          "with a GPU workstation can therefore reproduce the setup with the same deployment procedure."),
    ("p", "The study has limitations. The device experiment E2 has not yet been carried out, so the twin "
          "comparison has been validated only on simulators. The load test used virtual students on the same "
          "machine and a CPU simulator for jobs. The assistant evaluation is preliminary."),

    ("h1", "5. Conclusion"),
    ("p", "The paper presented a web platform that turns a laboratory's desktop NMR quantum computers and a "
          "consumer GPU into a shared resource accessible to students from a browser. A compact JSON "
          "representation, admission checks before the queue, pull agents for devices and an ideal twin for "
          "every device run form the core of the design. The evaluation showed simulation of up to 29 qubits on "
          "a 16 GB GPU with a 5.0–5.6-fold speed-up over the CPU, rejection of infeasible jobs in 3–14 ms, "
          "service of 50 simultaneous users without rejections after the rate limits were corrected, and "
          "deployment in about 20 minutes. Future work includes experiments on the NMR devices, noise models "
          "calibrated for them and the expert evaluation of the assistant."),
]

BACK = [
    ("Acknowledgments", "[To be completed by the authors.]"),
    ("Funding", "[To be completed by the authors.]"),
    ("Author Contributions", "[To be completed by the authors.]"),
    ("Conflicts of Interest", "The authors declare no conflict of interest."),
]

REFERENCES = [
    "J. Preskill, “Quantum computing in the NISQ era and beyond,” Quantum, vol. 2, p. 79, 2018.",
    "H. T. Nguyen, P. Krishnan, D. Krishnaswamy et al., “Quantum cloud computing: a review, open problems, and "
    "future directions,” arXiv:2404.11420, 2024.",
    "A. Ahmad, M. Waseem, B. Aljedaani et al., “Quantum computing as a service – a software engineering "
    "perspective,” arXiv:2510.04982, 2025.",
    "Amazon Web Services, “Amazon Braket documentation.” [Online]. Available: https://docs.aws.amazon.com/braket/",
    "Microsoft, “Azure Quantum documentation.” [Online]. Available: https://learn.microsoft.com/azure/quantum/",
    "S.-Y. Hou, G. Feng, Z. Wu et al., “SpinQ Gemini: a desktop quantum computing platform for education and "
    "research,” EPJ Quantum Technol., vol. 8, Art. 20, 2021.",
    "G. Feng, S.-Y. Hou, H. Zou et al., “SpinQ Triangulum: a commercial three-qubit desktop quantum computer,” "
    "IEEE Nanotechnol. Mag., vol. 16, no. 4, pp. 20–29, 2022.",
    "T. Xin, S. Huang, S. Lu et al., “NMRCloudQ: a quantum cloud experience on a nuclear magnetic resonance "
    "quantum computer,” Sci. Bull., vol. 63, no. 1, pp. 17–23, 2018.",
    "V. Stirbu, O. Kinanen, M. Haghparast, and T. Mikkonen, “Qubernetes: towards a unified cloud-native execution "
    "platform for hybrid classic-quantum computing,” Inf. Softw. Technol., vol. 175, Art. 107529, 2024.",
    "M. Tejedor, M. Grossi, C. Tüysüz et al., “Kubernetes-orchestrated hybrid quantum-classical workflows,” "
    "arXiv:2603.24206, 2026.",
    "P. Mantha, F. J. Kiwit, N. Saurabh et al., “Pilot-Quantum: a middleware for quantum-HPC resource, workload "
    "and task management,” in Proc. IEEE CCGrid, 2025, pp. 164–173.",
    "A. Shehata, P. Groszkowski, T. Naughton et al., “Bridging paradigms: designing for HPC-quantum "
    "convergence,” Future Gener. Comput. Syst., vol. 174, Art. 107980, 2026.",
    "R. Müller, M. Zanner, M. Schielein et al., “Towards a digital twin of noisy quantum computers: "
    "calibration-driven emulation of transmon qubits,” arXiv:2504.08313, 2025.",
    "A. McCaskey and T. Nguyen, “A MLIR dialect for quantum assembly languages,” in Proc. IEEE QCE, 2021, "
    "pp. 255–264.",
    "Y. Stade, L. Burgholzer, and R. Wille, “Towards supporting QIR: steps for adopting the quantum intermediate "
    "representation,” in Proc. SC '25 Workshops, ACM, 2025, pp. 1907–1915.",
    "M. Koch, A. Borgna, S. Sivarajah et al., “HUGR: a quantum-classical intermediate representation,” "
    "arXiv:2510.11420, 2025.",
    "A. Cross, A. Javadi-Abhari, T. Alexander et al., “OpenQASM 3: a broader and deeper quantum assembly "
    "language,” ACM Trans. Quantum Comput., vol. 3, no. 3, Art. 12, 2022.",
    "A. Javadi-Abhari, M. Treinish, K. Krsulich et al., “Quantum computing with Qiskit,” arXiv:2405.08810, 2024.",
    "W. J. B. Lee, S. Wang, S. Dutta et al., “SWAP attack: stealthy side-channel attack on multi-tenant quantum "
    "cloud system,” arXiv:2502.10115, 2025.",
    "J. Faj, I. Peng, J. Wahlgren, and S. Markidis, “Quantum computer simulations at warp speed: assessing the "
    "impact of GPU acceleration,” in Proc. IEEE e-Science, 2023, pp. 1–10.",
    "A. Asadi, A. Dusko, C.-Y. Park et al., “Hybrid quantum programming with PennyLane Lightning on HPC "
    "platforms,” arXiv:2403.02512, 2024.",
]


def fmt(p, *, align=J, size=12, indent=1.0, before=0, after=0, multiple=None):
    pf = p.paragraph_format
    pf.alignment = align
    pf.first_line_indent = Cm(indent)
    pf.space_before = Pt(before)
    pf.space_after = Pt(after)
    if multiple:
        pf.line_spacing = multiple
    else:
        pf.line_spacing_rule = WD_LINE_SPACING.SINGLE
    for r in p.runs:
        r.font.size = Pt(size)
    return p


def runs(p, text, size=12, bold=False):
    """Текст с **жирным**."""
    for part in re.split(r"(\*\*.+?\*\*)", text):
        if part:
            r = p.add_run(part.strip("*") if part.startswith("**") else part)
            r.bold = bold or part.startswith("**")
            r.font.size = Pt(size)
    return p


def para(doc, text="", **kw):
    p = doc.add_paragraph()
    runs(p, text, kw.get("size", 12), kw.pop("bold", False))
    return fmt(p, **kw)


def highlight(p):
    for r in p.runs:
        rpr = r._r.get_or_add_rPr()
        h = OxmlElement("w:highlight")
        h.set(qn("w:val"), "yellow")
        rpr.append(h)


def table(doc, caption, rows):
    para(doc, caption, align=J, indent=0, before=12, after=6)
    t = doc.add_table(rows=len(rows), cols=len(rows[0]))
    t.style = "Table Grid"
    t.alignment = WD_TABLE_ALIGNMENT.LEFT
    for i, row in enumerate(rows):
        for j, text in enumerate(row):
            cell = t.cell(i, j)
            p = cell.paragraphs[0]
            runs(p, text, 12, bold=i == 0)
            fmt(p, align=C if i == 0 else L, indent=0)
    return t


def equation(doc, formula, number):
    t = doc.add_table(rows=1, cols=2)
    t.autofit = False
    widths = (Cm(15), Cm(2))
    for j, (text, align) in enumerate(((formula, C), (number, WD_ALIGN_PARAGRAPH.RIGHT))):
        cell = t.cell(0, j)
        cell.width = widths[j]
        p = cell.paragraphs[0]
        runs(p, text)
        fmt(p, align=align, indent=0, before=6, after=6)


def main():
    doc = Document()
    sec = doc.sections[0]
    sec.page_height, sec.page_width = Cm(29.7), Cm(21)
    for side in ("top_margin", "bottom_margin", "left_margin", "right_margin"):
        setattr(sec, side, Cm(2))
    st = doc.styles["Normal"]
    st.font.name = "Times New Roman"
    st.element.rPr.rFonts.set(qn("w:eastAsia"), "Times New Roman")
    st.font.size = Pt(12)

    p = para(doc, "DOI: [assigned by the journal]", align=L, indent=0)
    p = para(doc, "[Firstname Lastname]¹*, [Firstname Lastname]²", align=C, indent=0, before=12, after=12)
    highlight(p)
    p = para(doc, "¹[Organization full name, City, Country]", align=C, indent=0)
    highlight(p)
    p = para(doc, "*email: [corresponding author e-mail]", align=C, indent=0)
    highlight(p)
    para(doc, TITLE, bold=True, align=C, indent=0, before=12, after=12, multiple=1.15)

    p = doc.add_paragraph()
    runs(p, "**Abstract:** " + ABSTRACT, size=10)
    fmt(p, align=J, size=10, indent=0, after=12, multiple=1.15)
    p = doc.add_paragraph()
    runs(p, "**Keywords:** " + KEYWORDS, size=10)
    fmt(p, align=J, size=10, indent=0, after=12, multiple=1.15)

    words = 0
    for block in BODY:
        kind = block[0]
        if kind == "h1":
            para(doc, block[1], bold=True, align=L, indent=1, before=12, after=3)
        elif kind == "h2":
            para(doc, block[1], align=L, indent=1, before=12, after=3)
        elif kind in ("p", "p_noindent"):
            para(doc, block[1], indent=1 if kind == "p" else 0)
            words += len(block[1].split())
        elif kind == "list":
            for item in block[1]:
                para(doc, "– " + item)
                words += len(item.split())
        elif kind == "table":
            table(doc, block[1], block[2])
        elif kind == "eq":
            equation(doc, block[1], block[2])

    for head, text in BACK:
        para(doc, head, bold=True, align=L, indent=1, before=12, after=3)
        p = para(doc, text)
        if text.startswith("["):
            highlight(p)

    para(doc, "References", bold=True, align=L, indent=1, before=12, after=3)
    for n, ref in enumerate(REFERENCES, 1):
        para(doc, f"[{n}] {ref}", indent=0)

    para(doc, "Information about authors", bold=True, align=L, indent=1, before=12, after=3)
    p = para(doc, "[Firstname Lastname] – [position, organization, city, country; research interests; "
                  "ORCID; e-mail].")
    highlight(p)

    doc.save(OUT)
    cited = sorted({int(n) for m in re.findall(r"\[([\d ,–]+)\]", " ".join(str(b[1]) for b in BODY))
                    for part in m.split(",") for n in
                    (range(int(part.split("–")[0]), int(part.split("–")[1]) + 1) if "–" in part else [part])})
    print(f"{OUT}\nслов в основном тексте: {words}; источников: {len(REFERENCES)}; "
          f"процитированы: {cited == list(range(1, len(REFERENCES) + 1))}")


if __name__ == "__main__":
    main()
