import { rosterSource } from '../../grader/roster';
import { EventHub } from '../events';
import { sendJson, type Router } from '../http';
import { overview } from '../status';

/** `GET /api/overview` (the semester page) and `GET /api/events` (the change stream). */
export function registerOverviewApi(router: Router, hub: EventHub): void {
  router.add('GET', '/api/overview', (_req, res) => {
    sendJson(res, 200, { exercises: overview(), rosterSource: rosterSource() ?? null });
  });
  router.add('GET', '/api/events', (_req, res) => hub.connect(res));
}
