import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { toPennyLane, toQasm3, toQiskit } from "../codegen";
import { useComposer } from "../store";

const TABS = [
  { id: "qasm", label: "OpenQASM 3", gen: toQasm3 },
  { id: "qiskit", label: "Qiskit", gen: toQiskit },
  { id: "pennylane", label: "PennyLane", gen: (ir: Parameters<typeof toQasm3>[0]) => toPennyLane(ir) },
] as const;

export function CodeView({ tab }: { tab: (typeof TABS)[number]["id"] }) {
  const { t } = useTranslation();
  const ir = useComposer((s) => s.ir);
  const code = useMemo(() => TABS.find((x) => x.id === tab)!.gen(ir), [ir, tab]);
  const [copied, setCopied] = useState(false);
  return (
    <div className="relative">
      <button
        className="btn absolute top-2 right-2 text-xs"
        onClick={() =>
          navigator.clipboard?.writeText(code).then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          })
        }
      >
        {copied ? t("composer.code.copied") : t("composer.code.copy")}
      </button>
      <pre className="max-h-80 overflow-auto rounded-[var(--radius-control)] bg-sunken p-3 font-mono text-xs leading-relaxed">{code}</pre>
    </div>
  );
}

export const CODE_TABS = TABS.map(({ id, label }) => ({ id, label }));
