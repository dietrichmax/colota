/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { type ReactNode, useEffect, useRef, useState } from "react"
import { Button } from "../components/Button.tsx"
import { CloudIcon, DownloadIcon, PlusIcon, RouteIcon } from "../components/icons.tsx"
import { PageHeading } from "../components/PageHeading.tsx"
import { Steps } from "../components/Steps.tsx"
import "./SetupHistoryStep.css"

type Choice = "fresh" | "google" | "files" | "app"

const CHOICES: { id: Choice; title: string; text: string; icon: ReactNode }[] = [
  { id: "fresh", title: "Start fresh", text: "Only new points from your phone", icon: <PlusIcon /> },
  {
    id: "google",
    title: "Google Timeline",
    text: "Export it in Google Maps on your phone, then import it in the Colota app",
    icon: <RouteIcon />
  },
  { id: "files", title: "Files", text: "Import them in the Colota app; they sync here", icon: <DownloadIcon /> },
  {
    id: "app",
    title: "Another app",
    text: "Import its export here and keep using both while you try Colota",
    icon: <CloudIcon />
  }
]

const FORMATS = ["GPX", "GeoJSON", "KML", "CSV"]

type Props = { steps: string[]; onDone: (importNext: boolean) => void }

export function SetupHistoryStep({ steps, onDone }: Props) {
  const heading = useRef<HTMLHeadingElement>(null)
  const [choice, setChoice] = useState<Choice>("fresh")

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
        {CHOICES.map(({ id, title, text, icon }) => (
          <label key={id} className="history-choice">
            <input type="radio" name="history" checked={choice === id} onChange={() => setChoice(id)} />
            <span className="history-choice-icon">{icon}</span>
            <span className="history-choice-text">
              <span className="history-choice-title">{title}</span>
              {text}
              {id === "files" && (
                <span className="history-formats">
                  {FORMATS.map((format) => (
                    <span key={format}>{format}</span>
                  ))}
                </span>
              )}
            </span>
          </label>
        ))}
      </fieldset>
      <div className="actions">
        <Button onClick={() => onDone(choice === "app")}>{choice === "app" ? "Continue to import" : "Finish"}</Button>
      </div>
    </div>
  )
}
