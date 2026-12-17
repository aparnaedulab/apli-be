import { Router } from 'express';
import { asyncHandler } from '../../middleware/errorHandler.js';
import { requireRole } from '../../middleware/auth.js';
import { can } from '../roles/can.js';
import { mailFrom, mailTransportName } from '../../lib/mailer.js';
import {
  DEFAULT_EMAIL_EVENTS,
  EMAIL_EVENTS,
  getEmailEvents,
  resetEmailEvents,
  saveEmailEvents,
} from '../mail/emailEvents.js';

/**
 * Admin -> Email: the emails Apli.ai sends by itself, event by event, and who
 * each goes to. The screen comes later; these are what it will use.
 */
export const emailRouter = Router();
emailRouter.use(requireRole('ADMIN'));

/** GET /api/admin/email/events - every event, what it is, and its settings. */
emailRouter.get(
  '/events',
  can('settings:write'),
  asyncHandler(async (_req, res) => {
    res.json({
      events: EMAIL_EVENTS,
      settings: await getEmailEvents(),
      defaults: DEFAULT_EMAIL_EVENTS,
      // So the screen can say whether anything can go out at all.
      transport: mailTransportName(),
      from: mailFrom(),
    });
  }),
);

/** PUT /api/admin/email/events - the super admin changes who gets what. */
emailRouter.put(
  '/events',
  can('settings:write'),
  asyncHandler(async (req, res) => {
    res.json({ settings: await saveEmailEvents(req.body, req.session.userId!) });
  }),
);

/** DELETE /api/admin/email/events - back to the defaults. */
emailRouter.delete(
  '/events',
  can('settings:write'),
  asyncHandler(async (_req, res) => {
    res.json({ settings: await resetEmailEvents() });
  }),
);
