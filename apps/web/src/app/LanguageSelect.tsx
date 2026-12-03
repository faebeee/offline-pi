import { useId } from "react";
import { browserLocale, isLocaleChosen, LOCALES, setLocale, useLocale, useT, type Locale } from "./i18n";
import { frameMessages } from "./messages";

/** The language of this device: one of Outpost's, or the browser's. */
export function LanguageSelect() {
  const t = useT(frameMessages);
  const locale = useLocale();
  const id = useId();
  const auto = LOCALES.find((l) => l.id === browserLocale())!.label;
  const value = isLocaleChosen() ? locale : "";
  return (
    <div className="field">
      <label className="label" htmlFor={id}>
        {t("language")}
      </label>
      <select id={id} className="input" value={value} onChange={(e) => setLocale((e.target.value || null) as Locale | null)}>
        <option value="">{t("languageAuto", { name: auto })}</option>
        {LOCALES.map((l) => (
          <option key={l.id} value={l.id} lang={l.id}>
            {l.label}
          </option>
        ))}
      </select>
      <span className="help">{t("languageHelp")}</span>
    </div>
  );
}
