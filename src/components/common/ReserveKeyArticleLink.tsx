import React, { memo } from '../../lib/teact/teact';

import buildClassName from '../../util/buildClassName';
import { getBlogUrl } from '../../util/url';

import useLang from '../../hooks/useLang';

import styles from './ReserveKeyArticleLink.module.scss';

interface OwnProps {
  className?: string;
}

const BLOG_ARTICLE_SLUG = 'quantum-protection-backup-keys-for-ton-wallets';

function ReserveKeyArticleLink({ className }: OwnProps) {
  const lang = useLang();

  return (
    <a
      className={buildClassName(styles.link, className)}
      href={`${getBlogUrl(lang.code!)}${BLOG_ARTICLE_SLUG}/`}
      target="_blank"
      rel="noopener noreferrer"
    >
      <span className={styles.text}>{lang('$qp_blog')}</span>
      <i className="icon-external" aria-hidden />
    </a>
  );
}

export default memo(ReserveKeyArticleLink);
