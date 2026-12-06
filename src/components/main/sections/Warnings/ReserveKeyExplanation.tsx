import React from '../../../../lib/teact/teact';

import useLang from '../../../../hooks/useLang';

import styles from './ReserveKeysWarning.module.scss';

import diagramUrl from '../../../../assets/reserve-key-derivation.svg';
import diagramRuUrl from '../../../../assets/reserve-key-derivation-ru.svg';

function ReserveKeyExplanation() {
  const lang = useLang();

  return (
    <details className={styles.explanation}>
      <summary>{lang('$qday_why')}</summary>
      <div className={styles.guide}>
        <p>
          {lang('$qday_explanation', {
            signatures: <strong>{lang('$qday_ed25519_signatures')}</strong>,
            resistance: (
              <a href="https://www.mdpi.com/2079-3197/12/6/125" target="_blank" rel="noopener noreferrer">
                {lang('$qday_quantum_resistant')}
              </a>
            ),
            suite: (
              <a
                href="https://www.nsa.gov/Cybersecurity/Post-Quantum-Cybersecurity-Resources/"
                target="_blank"
                rel="noopener noreferrer"
              >
                CNSA 2.0
              </a>
            ),
          })}
        </p>
        <figure>
          <img
            src={lang.code === 'ru' ? diagramRuUrl : diagramUrl}
            alt={lang('$qday_diagram_alt')}
            width={300}
            height={436}
          />
          <figcaption>{lang('$qday_diagram_caption')}</figcaption>
        </figure>
        <section>
          <p>{lang('$qday_independent_schemes')}</p>
          <ul>
            <li>{lang('$qday_scheme_ml')}</li>
            <li>{lang('$qday_scheme_slh')}</li>
          </ul>
          <p>{lang('$qday_scheme_risk')}</p>
        </section>
        <section>
          <p>{lang('$qday_migration')}</p>
          <p>{lang('$qday_proof')}</p>
          <a href="https://t.me/toncore/139" target="_blank" rel="noopener noreferrer">
            {lang('$qday_core_statement')}
          </a>
        </section>
      </div>
    </details>
  );
}

export default ReserveKeyExplanation;
