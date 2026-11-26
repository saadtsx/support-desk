import { test, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import AxeBuilder from '@axe-core/playwright';

const password = 'Browser-Test-Password-123';
test('a requester creates, edits, comments, filters, and deletes a ticket', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  await page.getByRole('button', { name: 'Create an account', exact: true }).click();
  await page.getByLabel('Full name').fill('Browser Reviewer');
  const email = `reviewer-${randomUUID()}@example.com`;
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Create account', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Hello, Browser.' })).toBeVisible();
  await page.getByRole('button', { name: 'New ticket', exact: true }).click();
  await page.getByLabel('Subject', { exact: true }).fill('Browser test: printer is offline');
  await page
    .getByLabel('Description', { exact: true })
    .fill('The office printer is offline after restarting the computer. Please investigate.');
  await page.getByRole('combobox', { name: 'Priority', exact: true }).selectOption('high');
  await page.getByRole('button', { name: 'Submit ticket' }).click();
  await expect(
    page.getByRole('heading', { name: 'Browser test: printer is offline' }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
    ),
  ).toBe(true);
  await page.getByLabel('Add a reply').fill('The network cable is connected.');
  await page.getByRole('button', { name: 'Send reply' }).click();
  await expect(page.getByText('The network cable is connected.', { exact: true })).toBeVisible();
  await page.getByRole('tab', { name: 'Activity' }).click();
  await expect(page.getByText('created this ticket', { exact: false })).toBeVisible();
  await page.getByRole('button', { name: 'Edit ticket', exact: true }).click();
  await page
    .getByLabel('Subject', { exact: true })
    .fill('Browser test: printer needs investigation');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(
    page.getByRole('heading', { name: 'Browser test: printer needs investigation' }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Close dialog' }).click();
  await page.getByRole('searchbox', { name: 'Search tickets' }).fill('no-such-printer');
  await expect(page.getByRole('heading', { name: 'No tickets match these filters' })).toBeVisible();
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await page.getByRole('button', { name: /Browser test: printer needs investigation/ }).click();
  await page.getByRole('button', { name: 'Delete ticket', exact: true }).click();
  await page.getByRole('button', { name: 'Confirm deletion' }).click();
  await expect(page.getByRole('heading', { name: 'A clear inbox. A fresh start.' })).toBeVisible();
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Welcome back.' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('an admin replies and resolves a ticket; the requester sees the result after signing in again', async ({
  browser,
  page,
  baseURL,
}) => {
  const email = `owner-${randomUUID()}@example.com`;
  const adminEmail = `admin-${randomUUID()}@example.com`;
  const headers = { 'X-Requested-With': 'SupportDesk', Origin: baseURL! };
  await page.request.post('/api/auth/register', {
    headers,
    data: { name: 'Ticket Owner', email, password },
  });
  const created = await page.request.post('/api/tickets', {
    headers,
    data: {
      title: 'Review the workspace access issue',
      description: 'I cannot access the shared workspace after the last update.',
      category: 'account',
      priority: 'high',
    },
  });
  expect(created.status()).toBe(201);
  const ticket = await created.json();
  const adminContext = await browser.newContext({ baseURL });
  const adminPage = await adminContext.newPage();
  try {
    const registered = await adminPage.request.post('/api/auth/register', {
      headers,
      data: { name: 'Support Reviewer', email: adminEmail, password },
    });
    expect(registered.status()).toBe(201);
    // Test setup only: application registration never accepts an admin role.
    const pool = new Pool({ connectionString: process.env.DATABASE_URL });
    try {
      await pool.query("UPDATE users SET role='admin' WHERE email=$1", [adminEmail]);
    } finally {
      await pool.end();
    }
    for (const status of ['in_progress', 'resolved', 'closed']) {
      const sample = await adminPage.request.post('/api/tickets', {
        headers,
        data: {
          title: `Sample ${status} request`,
          description: 'A sample request for checking every status presentation.',
          category: 'general',
        },
      });
      expect(sample.status()).toBe(201);
      const { id } = await sample.json();
      expect(
        (
          await adminPage.request.patch(`/api/tickets/${id}`, {
            headers,
            data: { status, version: 1 },
          })
        ).status(),
      ).toBe(200);
    }
    await adminPage.goto('/');
    await expect(adminPage.getByText('Admin workspace', { exact: true })).toBeVisible();
    await expect(adminPage.locator('.ticket-link').first()).toBeVisible();
    expect(
      (
        await new AxeBuilder({ page: adminPage })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
          .analyze()
      ).violations,
    ).toEqual([]);
    await adminPage.getByRole('searchbox', { name: 'Search tickets' }).fill(`SD-${ticket.number}`);
    await adminPage
      .getByRole('button', { name: `Open ticket SD-${ticket.number}`, exact: true })
      .click();
    await adminPage
      .getByLabel('Add a reply')
      .fill('Your workspace permission has been restored. Please try again.');
    await adminPage.getByRole('button', { name: 'Send reply' }).click();
    await expect(
      adminPage.getByText('Your workspace permission has been restored. Please try again.', {
        exact: true,
      }),
    ).toBeVisible();
    expect(
      (
        await new AxeBuilder({ page: adminPage })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
          .analyze()
      ).violations,
    ).toEqual([]);
    await adminPage.getByRole('combobox', { name: 'Status', exact: true }).selectOption('resolved');
    await adminPage.getByRole('button', { name: 'Update ticket' }).click();
    await expect(
      adminPage.getByRole('dialog').getByText('Resolved', { exact: true }).first(),
    ).toBeVisible();
    await page.goto('/');
    await page
      .getByRole('button', { name: `Open ticket SD-${ticket.number}`, exact: true })
      .click();
    await expect(
      page.getByText('Your workspace permission has been restored. Please try again.', {
        exact: true,
      }),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Edit ticket', exact: true })).toHaveCount(0);
    await expect(page.getByRole('dialog').getByText('Resolved', { exact: true })).toBeVisible();
  } finally {
    await adminContext.close();
  }
});
