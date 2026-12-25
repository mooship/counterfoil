import { InstallSteps } from './install-steps.tsx';
import { TimeZone } from './time-zone.tsx';

/** What the first page of Settings shows once it has been fetched. */
export function TimeZoneAndInstall() {
  return (
    <>
      <TimeZone />
      <InstallSteps />
    </>
  );
}
