import { useTranslation } from "react-i18next";
import { type Problem, problemText } from "./problems";

/** Текст ошибки/предупреждения на текущем языке интерфейса. */
export function useProblemText() {
  const { t, i18n } = useTranslation();
  return (p: Problem | null | undefined) => problemText(t, i18n.language, p);
}
