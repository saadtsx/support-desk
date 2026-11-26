import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { readConfig } from '../config.js';
import { createPool, migrate, transaction } from '../db.js';
import { createEvents } from '../events.js';

const config = readConfig();
const settings = z
  .object({
    SEED_ADMIN_EMAIL: z.email().transform((s) => s.toLowerCase()),
    SEED_ADMIN_PASSWORD: z
      .string()
      .min(12)
      .refine((s) => Buffer.byteLength(s) <= 72),
    SEED_USER_EMAIL: z.email().transform((s) => s.toLowerCase()),
    SEED_USER_PASSWORD: z
      .string()
      .min(12)
      .refine((s) => Buffer.byteLength(s) <= 72),
  })
  .refine(
    (v) => v.SEED_ADMIN_EMAIL !== v.SEED_USER_EMAIL,
    'Seed accounts must have different emails.',
  )
  .parse(process.env);
const pool = createPool(config.DATABASE_URL);
const events = createEvents();
try {
  await migrate(pool);
  const adminHash = await bcrypt.hash(settings.SEED_ADMIN_PASSWORD, 12);
  const userHash = await bcrypt.hash(settings.SEED_USER_PASSWORD, 12);
  await transaction(pool, async (client) => {
    await client.query('SELECT pg_advisory_xact_lock(58493622)');
    // Never silently promote an existing public account or reset its password.
    const existing = await client.query('SELECT id FROM users WHERE email=ANY($1::text[])', [
      [settings.SEED_ADMIN_EMAIL, settings.SEED_USER_EMAIL],
    ]);
    if (existing.rowCount)
      throw new Error(
        'Seed emails already exist. Seed only once with new, dedicated account emails.',
      );
    const admin = (
      await client.query(
        "INSERT INTO users(name,email,password_hash,role) VALUES('Alex Morgan',$1,$2,'admin') RETURNING id",
        [settings.SEED_ADMIN_EMAIL, adminHash],
      )
    ).rows[0];
    const user = (
      await client.query(
        "INSERT INTO users(name,email,password_hash) VALUES('Jamie Parker',$1,$2) RETURNING id",
        [settings.SEED_USER_EMAIL, userHash],
      )
    ).rows[0];
    const samples = [
      [
        'Unable to access the project workspace',
        'After signing in, the workspace shows an access denied message. I could access it yesterday. Please check the permissions for my account.',
        'account',
        'high',
        'open',
      ],
      [
        'Invoice shows an unexpected extra seat',
        'The latest invoice lists six seats, but our team has five active members. Could you help us review the billing period and seat count?',
        'billing',
        'medium',
        'in_progress',
      ],
      [
        'CSV export stops before completion',
        'Exporting the monthly report stops at 70 percent. I tried a smaller date range and it completed. The full range is November 1 through November 25.',
        'technical',
        'high',
        'in_progress',
      ],
      [
        'Update the contact email on my account',
        'Please help me understand how to change the contact email for notifications without changing my sign-in address.',
        'account',
        'low',
        'resolved',
      ],
      [
        'Notification preferences are not saving',
        'When I turn off weekly summaries and refresh the page, the setting turns on again. I tested this in two different browsers.',
        'technical',
        'medium',
        'open',
      ],
      [
        'Where can I find the onboarding guide?',
        'I am setting up the workspace for the first time and would like the checklist for inviting the rest of my team.',
        'general',
        'low',
        'resolved',
      ],
      [
        'Payment confirmation is missing',
        'The payment completed successfully, but the confirmation has not appeared in the billing page after thirty minutes.',
        'billing',
        'urgent',
        'open',
      ],
      [
        'Thanks for helping with the account setup',
        'The account setup instructions worked and our team can now sign in successfully. Keeping this ticket for our reference.',
        'general',
        'low',
        'closed',
      ],
      [
        'Dashboard takes a long time to load',
        'The dashboard takes about twenty seconds to load when I select the entire quarter. Other pages load normally.',
        'technical',
        'medium',
        'open',
      ],
    ];
    for (const [title, description, category, priority, status] of samples) {
      const ticket = (
        await client.query(
          'INSERT INTO tickets(user_id,title,description,category,priority) VALUES($1,$2,$3,$4,$5) RETURNING id',
          [user.id, title, description, category, priority],
        )
      ).rows[0];
      await events.dispatch(client, {
        type: 'ticket.created',
        ticketId: ticket.id,
        actorId: user.id,
      });
      if (status !== 'open') {
        await client.query('UPDATE tickets SET status=$1, version=2 WHERE id=$2', [
          status,
          ticket.id,
        ]);
        await events.dispatch(client, {
          type: 'status.changed',
          ticketId: ticket.id,
          actorId: admin.id,
          metadata: { from: 'open', to: status },
        });
        if (status === 'resolved')
          await events.dispatch(client, {
            type: 'ticket.resolved',
            ticketId: ticket.id,
            actorId: admin.id,
          });
        const comment = (
          await client.query(
            'INSERT INTO comments(ticket_id,user_id,body) VALUES($1,$2,$3) RETURNING id',
            [
              ticket.id,
              admin.id,
              status === 'in_progress'
                ? 'Thanks for the details. I’m looking into this and will share an update here.'
                : 'We have shared the steps to resolve this request. Please reply if you need anything else.',
            ],
          )
        ).rows[0];
        await events.dispatch(client, {
          type: 'comment.added',
          ticketId: ticket.id,
          actorId: admin.id,
          metadata: { commentId: comment.id },
        });
      }
    }
  });
  console.log(
    'Created two sample accounts and nine sample tickets. Credentials are the values you supplied in the seed environment variables.',
  );
} finally {
  await pool.end();
}
