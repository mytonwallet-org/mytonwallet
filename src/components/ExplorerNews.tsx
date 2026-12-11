import React, { memo, useEffect, useState } from '../lib/teact/teact';

import type { AgentNewsFeedItemV2, AgentNewsFeedLocaleV2 } from '../api/agentV2/protocol/types';

import { APP_NAME } from '../config';
import { requestMutation } from '../lib/fasterdom/fasterdom';
import buildClassName from '../util/buildClassName';
import { parseNewsPath } from '../util/deeplink';
import { getHostnameFromUrl, isValidUrl } from '../util/url';

import { AgentNewsParagraphs } from './agent/AgentNewsBody';

import styles from './ExplorerNews.module.scss';

import logo from '../assets/logo.webp';

interface Article {
  item: AgentNewsFeedItemV2;
  locale: AgentNewsFeedLocaleV2;
}

const COPY = {
  en: {
    open: 'Open in', sources: 'Sources', loading: 'Loading…',
    error: 'Could not load this story.', retry: 'Try Again',
  },
  ru: {
    open: 'Открыть в', sources: 'Источники', loading: 'Загрузка…',
    error: 'Не удалось загрузить новость.', retry: 'Повторить',
  },
};

function ExplorerNews() {
  const { pathname, searchParams } = new URL(window.location.href);
  const eventId = searchParams.has('digest') ? undefined : parseNewsPath(pathname);
  const lang = searchParams.get('lang') === 'ru' ? 'ru' : 'en';
  const [result, setResult] = useState<Article | 'error'>();
  const article = result === 'error' ? undefined : result;
  const locale = article?.locale ?? lang;
  const copy = COPY[locale];
  const item = article?.item;
  const appPath = eventId ? `agent?news=${eventId}&lang=${locale}` : undefined;

  useEffect(() => {
    if (!eventId) {
      setResult('error');
      return;
    }

    const controller = new AbortController();
    void fetch(`/news/${eventId}.json?lang=${lang}`, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error('News unavailable');
        const data: Article = await response.json();
        if (data.item.eventId !== eventId || (data.locale !== 'ru' && data.locale !== 'en')) {
          throw new Error('Unexpected news item');
        }
        setResult(data);
        requestMutation(() => {
          document.title = `${data.item.headline} · ${APP_NAME}`;
        });
      })
      .catch(() => {
        if (!controller.signal.aborted) setResult('error');
      });

    return () => controller.abort();
  }, [eventId, lang]);

  return (
    <main className={buildClassName(styles.page, 'custom-scroll')} lang={locale}>
      <article className={styles.article}>
        <header className={styles.header}>
          <img src={logo} alt="" width="32" height="32" />
          <span className={buildClassName(styles.brand, 'brand-font')}>{APP_NAME}</span>
          {appPath && (
            <nav className={styles.apps} aria-label={copy.open}>
              <span className={styles.openLabel}>{copy.open}</span>
              <a className={styles.open} href={`mtw://${appPath}`} aria-label={`${copy.open} My Wallet`}>My Wallet</a>
              <a className={styles.open} href={`gramwallet://${appPath}`} aria-label={`${copy.open} Gram Wallet`}>
                Gram Wallet
              </a>
            </nav>
          )}
        </header>
        {item ? (
          <>
            {Number.isFinite(Date.parse(item.deliveredAt)) && (
              <time className={styles.date} dateTime={item.deliveredAt}>
                {new Date(item.deliveredAt).toLocaleString(locale, { dateStyle: 'long', timeStyle: 'short' })}
              </time>
            )}
            <h1 className={styles.headline}>{item.headline}</h1>
            {item.imageUrl && <img className={styles.image} src={item.imageUrl} alt="" />}
            <AgentNewsParagraphs body={item.body} className={styles.paragraph} />
            {item.sources.length > 0 && (
              <footer className={styles.sources}>
                <b>{copy.sources}</b>
                {item.sources.map(({ name, url }) => isValidUrl(url) && (
                  <a href={url} target="_blank" rel="noopener noreferrer">{name || getHostnameFromUrl(url)}</a>
                ))}
              </footer>
            )}
          </>
        ) : (
          <div role="status">
            {result === 'error' ? <>{copy.error} <a href={window.location.href}>{copy.retry}</a></> : copy.loading}
          </div>
        )}
      </article>
    </main>
  );
}

export default memo(ExplorerNews);
