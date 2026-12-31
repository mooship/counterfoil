import { useSuspenseQuery } from '@tanstack/react-query';
import { Detail, Row, Rows } from '../../components/rows.tsx';
import { formatDateTime } from '../../i18n/locale.ts';
import { m } from '../../paraglide/messages.js';
import { aboutQuery } from '../../server/settings.ts';
import { StaleNotice } from '../../states/states.tsx';
import * as styles from './settings.css.ts';

const uses = { wikidata: m.about_wikidata, tvmaze: m.about_tvmaze };

const ours = {
  // The server sends these on to where the source of the copy that is running is.
  code: '/source',
  licence: '/source/licence',
  fontLicence: 'https://openfontlicense.org',
  // The build writes it, from what it put into the app and the Worker.
  notices: '/third-party-notices.txt',
};

function LicenceLink({ licence, href }: { licence: string; href: string }) {
  return (
    <a className={styles.standingLink} href={href}>
      {m.about_licence({ licence })}
    </a>
  );
}

export function AboutScreen() {
  const { data, isRefetchError, refetch } = useSuspenseQuery(aboutQuery);
  const { version, sources, jobs } = data;
  const seasons = jobs.find(({ name }) => name === 'season_refresh');

  return (
    <div className={styles.screen}>
      <StaleNotice isStale={isRefetchError} onRetry={() => refetch()} />
      <section className={styles.section}>
        <h2 className={styles.heading}>{m.about_sources_heading()}</h2>
        <Rows>
          {sources.map(({ source, name, licence, licenceUrl, url }) => (
            <Row key={source} name={name} headingLevel={3}>
              <Detail>{uses[source]()}</Detail>
              <div className={styles.links}>
                <a className={styles.standingLink} href={url}>
                  {new URL(url).host}
                </a>
                <LicenceLink licence={licence} href={licenceUrl} />
              </div>
            </Row>
          ))}
        </Rows>
      </section>
      <section className={styles.section}>
        <h2 className={styles.heading}>{m.about_jobs_heading()}</h2>
        <Rows>
          <Row name={m.about_job_seasons()} headingLevel={3}>
            {seasons ? <LastRun {...seasons} /> : <Detail>{m.about_job_never()}</Detail>}
          </Row>
        </Rows>
      </section>
      <section className={styles.section}>
        <h2 className={styles.heading}>{m.about_app_heading()}</h2>
        <Rows>
          <Row name={m.app_name()} headingLevel={3}>
            <Detail>{m.about_version({ version })}</Detail>
            <Detail>{m.about_font()}</Detail>
            <div className={styles.links}>
              <a className={styles.standingLink} href={ours.code}>
                {m.about_code()}
              </a>
              <LicenceLink licence="AGPL-3.0-only" href={ours.licence} />
              <a className={styles.standingLink} href={ours.fontLicence}>
                {m.about_font_licence({ licence: 'OFL-1.1' })}
              </a>
              {/* A file of this site would take the place of an installed app, with no way back. */}
              <a
                className={styles.standingLink}
                href={ours.notices}
                target="_blank"
                rel="noreferrer"
              >
                {m.about_notices()}
              </a>
            </div>
          </Row>
        </Rows>
      </section>
    </div>
  );
}

type Run = { startedAt: string; finishedAt: string | null; done: number; failed: number };

function LastRun({
  startedAt,
  finishedAt,
  done,
  failed,
  errorCode,
}: Run & { errorCode: string | null }) {
  const when = formatDateTime(new Date(finishedAt ?? startedAt));
  return (
    <>
      <Detail>{finishedAt ? m.about_job_finished({ when }) : m.about_job_running({ when })}</Detail>
      <Detail>{m.about_job_done({ count: done })}</Detail>
      {failed > 0 && <Detail>{m.about_job_failed({ count: failed })}</Detail>}
      {errorCode === 'internal' && <Detail>{m.about_job_trouble()}</Detail>}
    </>
  );
}
