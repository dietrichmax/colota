/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useEffect, useRef, useState } from "react"
import { Button } from "../components/ui/Button.tsx"
import { PageHeading } from "../components/ui/PageHeading.tsx"
import { SelectField } from "../components/ui/SelectField.tsx"
import { Steps } from "../components/ui/Steps.tsx"
import "./SetupHistoryStep.css"

type Choice = "fresh" | "google" | "files" | "app"

const CHOICES: { id: Choice; title: string; text: string }[] = [
  { id: "fresh", title: "Start fresh", text: "Only new points from your phone" },
  {
    id: "google",
    title: "Google Timeline",
    text: "Export it in Google Maps on your phone, then import it in the Colota app"
  },
  { id: "files", title: "Files", text: "GPX, GeoJSON, KML or CSV. Import them in the Colota app; they sync here" },
  { id: "app", title: "From another app", text: "Import its export here and keep using both while you try Colota" }
]

/** The apps whose export the import page reads. */
const APPS = [["dawarich", "Dawarich"]] as const

type Props = { steps: string[]; onDone: (importNext: boolean) => void }

export function SetupHistoryStep({ steps, onDone }: Props) {
  const heading = useRef<HTMLHeadingElement>(null)
  const [choice, setChoice] = useState<Choice>("fresh")
  const [app, setApp] = useState<string>(APPS[0][0])

  useEffect(() => heading.current?.focus(), [])

  return (
    <div className="content">
      <Steps label="Setup steps" steps={steps} current={steps.indexOf("History")} />
      <PageHeading
        ref={heading}
        title="Bring your history"
        subtitle="Where are your older locations? You can add more later."
      />
      <fieldset className="history-choices">
        <legend className="visually-hidden">Where your history comes from</legend>
        {CHOICES.map(({ id, title, text }) => (
          <label key={id} className="history-choice">
            <input type="radio" name="history" checked={choice === id} onChange={() => setChoice(id)} />
            <span className="history-choice-text">
              <span className="history-choice-title">{title}</span>
              {text}
            </span>
          </label>
        ))}
        {choice === "app" && (
          <div className="history-app">
            <SelectField label="App" value={app} options={APPS} onChange={setApp} />
          </div>
        )}
      </fieldset>
      <div className="actions">
        <Button onClick={() => onDone(choice === "app")}>{choice === "app" ? "Continue to import" : "Finish"}</Button>
      </div>
    </div>
  )
}
