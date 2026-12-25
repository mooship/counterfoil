import { InstallSteps } from './install-steps.tsx';
import { TimeZone } from './time-zone.tsx';

/** What the first page of Settings shows once it has been fetched. */
export function TimeZoneAndInstall(props: Parameters<typeof TimeZone>[0]) {
  return (
    <>
      <TimeZone {...props} />
      <InstallSteps />
    </>
  );
}
