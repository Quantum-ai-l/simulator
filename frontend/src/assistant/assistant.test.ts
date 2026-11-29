import { describe, expect, it } from "vitest";
import { cleanLatex } from "./markdown";
import { splitEvents } from "./stream";

describe("поток помощника", () => {
  it("разбирает NDJSON по строкам и оставляет неполный хвост", () => {
    const { events, rest } = splitEvents('{"type":"meta","provider":"offline","fallback":false}\n{"type":"text","text":"Ку');
    expect(events).toEqual([{ type: "meta", provider: "offline", fallback: false }]);
    expect(rest).toBe('{"type":"text","text":"Ку');
    expect(splitEvents(rest + 'бит"}\n').events).toEqual([{ type: "text", text: "Кубит" }]);
  });
});

describe("очистка LaTeX", () => {
  it("переводит частые конструкции в обычные символы", () => {
    expect(cleanLatex("$\\frac{|0\\rangle+|1\\rangle}{\\sqrt{2}}$")).toBe("(|0⟩+|1⟩)/(√2)");
    expect(cleanLatex("кубит $q[0]$ и угол \\theta = \\pi/2")).toBe("кубит q[0] и угол θ = π/2");
    expect(cleanLatex("цена $5")).toBe("цена $5"); // одиночный $ без пары не трогаем
    // так реально ответила gemma4 при живой проверке
    expect(cleanLatex("гейт $\\text{H}$ на $q[0]$ даёт 50% $|0\\rangle$")).toBe("гейт H на q[0] даёт 50% |0⟩");
    // из ответа gemma4 в эксперименте E6 о гейте CNOT
    expect(cleanLatex("отмечен символом $\\oplus$")).toBe("отмечен символом ⊕");
  });
});
