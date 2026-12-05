import React, { memo } from '../../lib/teact/teact';

import {
  ANIMATED_STICKER_MIDDLE_SIZE_PX,
  APP_NAME,
  APP_PRIVACY_POLICY_URL,
  APP_TERMS_OF_USE_URL,
  APP_THIRD_PARTY_PROVIDERS_URL,
} from '../../config';
import renderText from '../../global/helpers/renderText';
import buildClassName from '../../util/buildClassName';
import getTestId from '../../util/getTestId';
import { handleUrlClick } from '../../util/openUrl';
import { ANIMATED_STICKERS_PATHS } from '../ui/helpers/animatedAssets';

import useHistoryBack from '../../hooks/useHistoryBack';
import useLang from '../../hooks/useLang';
import useScrolledState from '../../hooks/useScrolledState';

import AnimatedIconWithPreview from '../ui/AnimatedIconWithPreview';
import SettingsHeader from './SettingsHeader';

import styles from './Settings.module.scss';

import policyImg from '../../assets/settings/settings_policy.svg';
import termsImg from '../../assets/settings/settings_terms.svg';
import thirdPartyImg from '../../assets/settings/settings_third-party.svg';

interface OwnProps {
  isActive: boolean;
  onBackClick: NoneToVoidFunction;
}

function SettingsDisclaimer({ isActive, onBackClick }: OwnProps) {
  const lang = useLang();

  useHistoryBack({
    isActive,
    onBack: onBackClick,
  });

  const { isScrolled, handleScroll } = useScrolledState();

  return (
    <div className={styles.slide}>
      <SettingsHeader isScrolled={isScrolled} onBackClick={onBackClick} />

      <div
        className={buildClassName(styles.content, styles.content_noScroll)}
      >
        <div className={styles.stickerAndTitle}>
          <AnimatedIconWithPreview
            play={isActive}
            tgsUrl={ANIMATED_STICKERS_PATHS.snitch}
            previewUrl={ANIMATED_STICKERS_PATHS.snitchPreview}
            noLoop={false}
            nonInteractive
            size={ANIMATED_STICKER_MIDDLE_SIZE_PX}
          />
          <div className={styles.sideTitle} data-testid={getTestId('responsibility_title')}>
            {lang('Use Responsibly')}
          </div>
        </div>
        <div className={buildClassName(styles.blockAbout, 'custom-scroll')} onScroll={handleScroll}>
          <p className={styles.text}>{renderText(lang('$auth_responsibly_description1', { app_name: APP_NAME }))}</p>
          <p className={styles.text}>{renderText(lang('$auth_responsibly_description2'))}</p>
          <p className={styles.text}>{renderText(lang('$auth_responsibly_description3', { app_name: APP_NAME }))}</p>
          <p className={styles.text}>{renderText(lang('$auth_responsibly_description4'))}</p>
        </div>
        <div className={buildClassName(styles.settingsBlock, styles.legalLinks)}>
          {renderLink(APP_TERMS_OF_USE_URL, termsImg, lang('Terms of Use'))}
          {renderLink(APP_PRIVACY_POLICY_URL, policyImg, lang('Privacy Policy'))}
          {renderLink(APP_THIRD_PARTY_PROVIDERS_URL, thirdPartyImg, lang('Third-Party Provider Terms'))}
        </div>
      </div>
    </div>
  );
}

function renderLink(url: string, icon: string, title: string) {
  return (
    <a href={url} target="_blank" rel="noreferrer" className={styles.item} onClick={handleUrlClick}>
      <img className={styles.menuIcon} src={icon} alt="" />
      <span className={styles.itemTitle}>{title}</span>

      <i className={buildClassName(styles.iconChevronRight, 'icon-chevron-right')} aria-hidden />
    </a>
  );
}

export default memo(SettingsDisclaimer);
