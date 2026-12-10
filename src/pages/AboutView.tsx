import licenseText from '../../LICENSE?raw'
import { ViewHeading } from '../components/layout/ViewHeading'

export function AboutView() {
  return (
    <section className="view-stack min-w-0">
      <ViewHeading title="About OpenVoicePad" />
      <p className="muted max-w-prose">
        OpenVoicePad records or imports audio and transcribes speech on your
        device using Whisper. You can edit, save, and export your transcripts
        from the browser.
      </p>
      <p>Copyright (C) {new Date().getFullYear()}, Artur Gajewski</p>
      <p>
        <a
          className="underline underline-offset-2"
          href="https://github.com/artur-gajewski/OpenVoicePad"
          target="_blank"
          rel="noopener noreferrer"
        >
          Source code on GitHub
        </a>
      </p>
      <p>
        Licensed under the{' '}
        <strong>GNU Affero General Public License v3 (AGPL v3)</strong>.
      </p>
      <details className="detail-box min-w-0">
        <summary>Read the full license</summary>
        <pre
          className="mt-3 max-h-[50dvh] overflow-auto whitespace-pre-wrap text-sm leading-relaxed"
          tabIndex={0}
          aria-label="Full license text"
        >
          {licenseText}
        </pre>
      </details>
    </section>
  )
}
