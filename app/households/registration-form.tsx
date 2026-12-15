"use client";

import { startTransition, useActionState, useRef, useState } from "react";
import type { RegistrationField } from "@/lib/households";
import type { RegisterState } from "./actions";
import {
  AGE_BAND_LABEL,
  FLAG_LABEL,
  RELATION_LABEL,
  SEX_LABEL,
  ghostButton,
  inputClass,
  labelClass,
  okButton,
  primaryButton,
} from "./ui";

type Member = {
  key: number;
  name: string;
  relation: string;
  sex: string;
  ageBand: string;
};

const STEPS = ["Head of household", "Family members", "Consent"] as const;
const FIELD_STEP: Record<RegistrationField, number> = {
  headName: 0,
  phone: 0,
  area: 0,
  address: 0,
  notes: 0,
  head: 0,
  members: 1,
  flags: 1,
  consent: 2,
};
const MAX_FLAGS = 3;
const OTHER_RELATIONS = ["spouse", "child", "parent", "sibling", "other"];

// All three steps stay in one form so nothing is lost when going back. It is
// submitted by hand, not through <form action>, because React clears a form
// after an action and the volunteer would lose everything on a server error.
export function RegistrationForm({
  action,
  areas,
  consent,
}: {
  action: (prev: RegisterState, formData: FormData) => Promise<RegisterState>;
  areas: string[];
  consent: { version: string; en: readonly string[]; ar: readonly string[] };
}) {
  const [state, dispatch, pending] = useActionState(action, undefined);
  const [step, setStep] = useState(0);
  const [shownError, setShownError] = useState<RegisterState>(undefined);
  const [headName, setHeadName] = useState("");
  const [members, setMembers] = useState<Member[]>([]);
  const [flags, setFlags] = useState<string[]>([]);
  const [agreed, setAgreed] = useState(false);
  const [lang, setLang] = useState<"en" | "ar">("en");
  const [warningShown, setWarningShown] = useState(false);
  const nextKey = useRef(1);
  const form = useRef<HTMLFormElement>(null);
  const steps = useRef<(HTMLDivElement | null)[]>([]);

  // A server error sends the volunteer back to the step with the field to fix.
  if (state !== shownError) {
    setShownError(state);
    if (state?.field) setStep(FIELD_STEP[state.field]);
    setWarningShown(Boolean(state?.duplicates?.length));
  }

  function stepIsValid(i: number) {
    const fields =
      steps.current[i]?.querySelectorAll<HTMLInputElement | HTMLSelectElement>(
        "input, select, textarea",
      ) ?? [];
    for (const f of fields) {
      if (!f.checkValidity()) {
        setStep(i);
        requestAnimationFrame(() => f.reportValidity());
        return false;
      }
    }
    return true;
  }

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    for (let i = 0; i < STEPS.length; i++) if (!stepIsValid(i)) return;
    if (!agreed) return;
    const data = new FormData(e.currentTarget);
    startTransition(() => dispatch(data));
  }

  function saveAnyway() {
    if (!form.current) return;
    const data = new FormData(form.current);
    data.set("duplicateChecked", "yes");
    startTransition(() => dispatch(data));
  }

  const updateMember = (key: number, patch: Partial<Member>) =>
    setMembers(members.map((m) => (m.key === key ? { ...m, ...patch } : m)));

  return (
    <form
      ref={form}
      onSubmit={submit}
      noValidate
      className="flex flex-col gap-4"
    >
      {warningShown && state?.duplicates && (
        <div>
          <div
            role="alert"
            className="-mx-4 mb-4 bg-[#8a3a0b] px-4 py-5 text-white"
          >
            <div className="mb-2 grid size-14 place-items-center rounded-full bg-white text-3xl font-black text-[#8a3a0b]">
              !
            </div>
            <h2 className="text-2xl font-extrabold">Possible duplicate</h2>
            <p className="mt-1 text-lg">
              This family may already be registered
            </p>
          </div>
          <ul className="flex flex-col gap-2">
            {state.duplicates.map((d, i) => (
              <li
                key={i}
                className="rounded-xl border-2 border-[#8a3a0b] bg-[#fbeee2] p-3"
              >
                <p className="text-lg font-extrabold">
                  <bdi>{d.headName}</bdi>
                </p>
                <p className="text-sm text-zinc-700">
                  {d.area} · registered{" "}
                  {new Date(d.registeredAt).toLocaleDateString("en-GB", {
                    day: "numeric",
                    month: "short",
                    year: "numeric",
                  })}
                </p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {d.reasons.map((r) => (
                    <span
                      key={r}
                      className="rounded-md border border-[#8a3a0b] bg-white px-2 py-0.5 text-xs font-bold text-[#8a3a0b]"
                    >
                      {r}
                    </span>
                  ))}
                </div>
              </li>
            ))}
          </ul>
          <p className="mt-3 text-sm text-zinc-700">
            Ask: &quot;Did you register with us before, maybe with another
            volunteer?&quot; If yes, don&apos;t save; search for them instead.
          </p>
          <p className="mt-2 text-sm text-zinc-700">
            If you save anyway, a coordinator will check both records. Nothing
            is merged automatically.
          </p>
          <div className="mt-4 flex flex-col gap-2">
            <button
              type="button"
              onClick={saveAnyway}
              disabled={pending}
              className="block w-full rounded-xl bg-[#8a3a0b] px-4 py-4 text-center text-lg font-extrabold text-white disabled:bg-zinc-300"
            >
              {pending ? "Saving…" : "Save anyway, send for review"}
            </button>
            <button
              type="button"
              onClick={() => {
                setWarningShown(false);
                setStep(0);
              }}
              className={ghostButton}
            >
              Go back and check
            </button>
          </div>
        </div>
      )}

      <div hidden={warningShown} className="flex flex-col gap-4">
        <div aria-hidden className="flex gap-1.5">
          {STEPS.map((s, i) => (
            <i
              key={s}
              className={`h-1.5 flex-1 rounded-full ${i <= step ? "bg-[#14508a]" : "bg-zinc-200"}`}
            />
          ))}
        </div>
        <p className="text-sm font-bold text-zinc-600">
          Step {step + 1} of {STEPS.length} · {STEPS[step]}
        </p>

        <div
          ref={(el) => void (steps.current[0] = el)}
          hidden={step !== 0}
          className="flex flex-col gap-4"
        >
          <label className={labelClass}>
            Head of household name
            <input
              name="headName"
              required
              maxLength={120}
              value={headName}
              onChange={(e) => setHeadName(e.target.value)}
              className={inputClass}
              dir="auto"
            />
            <span className="text-xs font-normal text-zinc-600">
              Arabic or Latin, as the family spells it
            </span>
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className={labelClass}>
              Sex
              <select
                name="headSex"
                required
                defaultValue=""
                className={inputClass}
              >
                <option value="" disabled>
                  Choose
                </option>
                {Object.entries(SEX_LABEL).map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </select>
            </label>
            <label className={labelClass}>
              Age band
              <select
                name="headAgeBand"
                required
                defaultValue=""
                className={inputClass}
              >
                <option value="" disabled>
                  Choose
                </option>
                {Object.entries(AGE_BAND_LABEL).map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label className={labelClass}>
            <span>
              Phone{" "}
              <span className="font-normal text-zinc-600">(optional)</span>
            </span>
            <input
              name="phone"
              type="tel"
              inputMode="tel"
              maxLength={25}
              className={inputClass}
              placeholder="03 123 456"
            />
            <span className="text-xs font-normal text-zinc-600">
              Any format: 03 412 587, +961 3 412 587
            </span>
          </label>
          <label className={labelClass}>
            Area
            <input
              name="area"
              required
              maxLength={80}
              list="known-areas"
              className={inputClass}
              autoComplete="off"
            />
            <datalist id="known-areas">
              {areas.map((a) => (
                <option key={a} value={a} />
              ))}
            </datalist>
          </label>
          <label className={labelClass}>
            <span>
              Address{" "}
              <span className="font-normal text-zinc-600">(optional)</span>
            </span>
            <input
              name="address"
              maxLength={200}
              className={inputClass}
              placeholder="Street, building, floor"
              dir="auto"
            />
          </label>
          <label className={labelClass}>
            <span>
              Notes{" "}
              <span className="font-normal text-zinc-600">(optional)</span>
            </span>
            <textarea
              name="notes"
              maxLength={500}
              rows={2}
              className={inputClass}
              placeholder="Anything the coordinator should know"
              dir="auto"
            />
          </label>
        </div>

        <div
          ref={(el) => void (steps.current[1] = el)}
          hidden={step !== 1}
          className="flex flex-col gap-3"
        >
          <div className="rounded-xl border-2 border-zinc-300 px-3 py-2.5">
            <p className="font-bold" dir="auto">
              {headName || "Head of household"}
            </p>
            <p className="text-sm text-zinc-600">Head of household</p>
          </div>
          {members.map((m, i) => (
            <fieldset
              key={m.key}
              className="flex flex-col gap-2 rounded-xl border-2 border-zinc-300 p-3"
            >
              <div className="flex items-center justify-between">
                <legend className="text-sm font-bold">Member {i + 2}</legend>
                <button
                  type="button"
                  onClick={() =>
                    setMembers(members.filter((x) => x.key !== m.key))
                  }
                  className="text-sm font-semibold text-[#14508a]"
                >
                  Remove
                </button>
              </div>
              <input
                name="memberName"
                aria-label={`Member ${i + 2} name`}
                required
                maxLength={120}
                value={m.name}
                onChange={(e) => updateMember(m.key, { name: e.target.value })}
                placeholder="Name"
                className={inputClass}
                dir="auto"
              />
              <div className="grid grid-cols-3 gap-2">
                <select
                  name="memberRelation"
                  aria-label={`Member ${i + 2} relation`}
                  required
                  value={m.relation}
                  onChange={(e) =>
                    updateMember(m.key, { relation: e.target.value })
                  }
                  className={inputClass}
                >
                  <option value="" disabled>
                    Relation
                  </option>
                  {OTHER_RELATIONS.map((r) => (
                    <option key={r} value={r}>
                      {RELATION_LABEL[r]}
                    </option>
                  ))}
                </select>
                <select
                  name="memberSex"
                  aria-label={`Member ${i + 2} sex`}
                  required
                  value={m.sex}
                  onChange={(e) => updateMember(m.key, { sex: e.target.value })}
                  className={inputClass}
                >
                  <option value="" disabled>
                    Sex
                  </option>
                  {Object.entries(SEX_LABEL).map(([v, l]) => (
                    <option key={v} value={v}>
                      {l}
                    </option>
                  ))}
                </select>
                <select
                  name="memberAgeBand"
                  aria-label={`Member ${i + 2} age band`}
                  required
                  value={m.ageBand}
                  onChange={(e) =>
                    updateMember(m.key, { ageBand: e.target.value })
                  }
                  className={inputClass}
                >
                  <option value="" disabled>
                    Age
                  </option>
                  {Object.entries(AGE_BAND_LABEL).map(([v, l]) => (
                    <option key={v} value={v}>
                      {l}
                    </option>
                  ))}
                </select>
              </div>
            </fieldset>
          ))}
          {members.length < 29 && (
            <button
              type="button"
              onClick={() =>
                setMembers([
                  ...members,
                  {
                    key: nextKey.current++,
                    name: "",
                    relation: "",
                    sex: "",
                    ageBand: "",
                  },
                ])
              }
              className={ghostButton}
            >
              + Add member
            </button>
          )}
          <p className="text-sm text-zinc-600">
            Household size: <b>{members.length + 1}</b> (counted from the
            members)
          </p>
          <fieldset>
            <legend className="text-sm font-semibold">
              Vulnerability{" "}
              <span className="font-normal text-zinc-600">
                (up to {MAX_FLAGS})
              </span>
            </legend>
            <div className="mt-2 flex flex-wrap gap-2">
              {Object.entries(FLAG_LABEL).map(([v, l]) => {
                const on = flags.includes(v);
                const full = !on && flags.length >= MAX_FLAGS;
                return (
                  <label
                    key={v}
                    className={`cursor-pointer rounded-full border-2 px-3 py-1.5 text-sm font-semibold ${
                      on
                        ? "border-[#14508a] bg-[#14508a] text-white"
                        : full
                          ? "border-dashed border-zinc-300 text-zinc-400"
                          : "border-zinc-300"
                    }`}
                  >
                    <input
                      type="checkbox"
                      name="flags"
                      value={v}
                      checked={on}
                      disabled={full}
                      onChange={() =>
                        setFlags(
                          on ? flags.filter((f) => f !== v) : [...flags, v],
                        )
                      }
                      className="sr-only"
                    />
                    {l}
                  </label>
                );
              })}
            </div>
          </fieldset>
        </div>

        <div
          ref={(el) => void (steps.current[2] = el)}
          hidden={step !== 2}
          className="flex flex-col gap-3"
        >
          <p className="text-sm font-bold text-zinc-600">
            Read this to the family
          </p>
          <div
            role="group"
            aria-label="Consent language"
            className="grid grid-cols-2 overflow-hidden rounded-lg border-2 border-[#14508a]"
          >
            {(["en", "ar"] as const).map((l) => (
              <button
                key={l}
                type="button"
                aria-pressed={lang === l}
                onClick={() => setLang(l)}
                className={`py-2 font-bold ${lang === l ? "bg-[#14508a] text-white" : "text-[#14508a]"}`}
              >
                {l === "en" ? "English" : "العربية"}
              </button>
            ))}
          </div>
          <div
            lang={lang}
            dir={lang === "ar" ? "rtl" : "ltr"}
            className="rounded-xl border-2 border-zinc-300 p-3 leading-relaxed"
          >
            <p className="mb-2 text-xs font-bold text-zinc-600">
              Consent text {consent.version}
            </p>
            {consent[lang].map((p) => (
              <p key={p} className="mb-2">
                {p}
              </p>
            ))}
          </div>
          <input type="hidden" name="consentVersion" value={consent.version} />
          <label className="flex items-start gap-3 rounded-xl border-2 border-[#14508a] p-3 font-bold">
            <input
              type="checkbox"
              name="consent"
              value="yes"
              checked={agreed}
              onChange={(e) => setAgreed(e.target.checked)}
              className="mt-1 size-5"
            />
            I read this to the family and they agreed
          </label>
          <p className="text-sm text-zinc-600">
            Saved with the household: text version, date and time, and your
            name.
          </p>
        </div>

        {state?.error && (
          <p
            role="alert"
            className="rounded-lg bg-red-50 p-3 text-sm font-semibold text-red-800"
          >
            {state.error}
          </p>
        )}

        <div className="flex flex-col gap-2">
          {step < STEPS.length - 1 ? (
            // Separate keys: if React reused one element for both buttons, the
            // click on "Next" would turn it into the submit button and send the form.
            <button
              key="next"
              type="button"
              onClick={() => stepIsValid(step) && setStep(step + 1)}
              className={primaryButton}
            >
              Next: {STEPS[step + 1].toLowerCase()}
            </button>
          ) : (
            <button
              key="save"
              type="submit"
              disabled={!agreed || pending}
              className={okButton}
            >
              {pending ? "Saving…" : "Save household"}
            </button>
          )}
          {step > 0 && (
            <button
              type="button"
              onClick={() => setStep(step - 1)}
              className="py-2 text-sm font-semibold text-zinc-700"
            >
              ← Back
            </button>
          )}
        </div>
      </div>
    </form>
  );
}
