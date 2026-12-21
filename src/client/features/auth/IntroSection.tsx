import {
  DATA_HEADING,
  DATA_PARAGRAPHS,
  FAQ,
  FAQ_HEADING,
  FEATURES,
  FEATURES_HEADING,
  INTRO_HEADING,
  INTRO_PARAGRAPHS,
  STATUS_NOTE,
  STEPS,
  STEPS_HEADING,
} from '../../content/intro';

export function IntroSection() {
  return (
    <div className="intro">
      <section className="panel intro-block" aria-labelledby="intro-about">
        <h2 id="intro-about">{INTRO_HEADING}</h2>
        {INTRO_PARAGRAPHS.map((text) => (
          <p key={text}>{text}</p>
        ))}
      </section>
      <section className="panel intro-block" aria-labelledby="intro-features">
        <h2 id="intro-features">{FEATURES_HEADING}</h2>
        <ul>
          {FEATURES.map((text) => (
            <li key={text}>{text}</li>
          ))}
        </ul>
      </section>
      <section className="panel intro-block" aria-labelledby="intro-steps">
        <h2 id="intro-steps">{STEPS_HEADING}</h2>
        <ol>
          {STEPS.map((text) => (
            <li key={text}>{text}</li>
          ))}
        </ol>
      </section>
      <section className="panel intro-block" aria-labelledby="intro-data">
        <h2 id="intro-data">{DATA_HEADING}</h2>
        {DATA_PARAGRAPHS.map((text) => (
          <p key={text}>{text}</p>
        ))}
      </section>
      <section className="panel intro-block" aria-labelledby="intro-faq">
        <h2 id="intro-faq">{FAQ_HEADING}</h2>
        <dl>
          {FAQ.map((item) => (
            <div key={item.question} className="intro-faq-item">
              <dt>{item.question}</dt>
              <dd>{item.answer}</dd>
            </div>
          ))}
        </dl>
      </section>
      <p className="muted intro-status">{STATUS_NOTE}</p>
    </div>
  );
}
