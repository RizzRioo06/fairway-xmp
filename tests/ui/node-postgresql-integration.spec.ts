import { expect, test } from '@playwright/test';
import type { CreationJobsSnapshot } from '../../src/node-project-creation/types';

// In-memory bridge fixtures only: no npm, project scripts, credentials or databases.
test('PostgreSQL remains usable during Node setup and both workspaces survive navigation', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Example paths', { exact: true }).selectOption('macOS');
  await page.evaluate(async () => {
    const path = '/src/ui-test/node-creation.ts';
    (await import(path)).configure({ duration: 120000 });
  });
  const jobs = () => page.evaluate(async () => {
    const path = '/src/ui-test/backend.ts';
    return (await import(path)).invoke('node_project_creation_jobs') as Promise<CreationJobsSnapshot>;
  });

  await page.getByRole('button', { name: 'Node Projects', exact: true }).click();
  await page.getByRole('button', { name: 'Create New Project', exact: true }).click();
  const wizard = page.getByRole('dialog', { name: 'Create Node project', exact: true });
  await wizard.getByRole('radio', { name: /Plain Node.js JavaScript/ }).check();
  await wizard.getByRole('button', { name: 'Configure project', exact: true }).click();
  await wizard.getByLabel('Project name', { exact: true }).fill('combined-fixture');
  await wizard.getByRole('button', { name: 'Choose parent folder…' }).click();
  await wizard.getByLabel('Node.js runtime', { exact: true }).selectOption('creation-node-24');
  await wizard.getByRole('button', { name: 'Check setup', exact: true }).click();
  await wizard.getByRole('button', { name: 'Review setup', exact: true }).click();
  await wizard.getByRole('checkbox', { name: /^I approve/ }).check();
  await wizard.getByRole('button', { name: 'Create and install', exact: true }).click();
  await expect(wizard.getByRole('button', { name: 'Cancel setup', exact: true })).toBeEnabled();
  const original = (await jobs()).jobs[0].jobId;
  await wizard.getByRole('button', { name: 'Hide setup', exact: true }).click();

  await page.getByRole('button', { name: 'Browse Data', exact: true }).click();
  await page.getByRole('tab', { name: 'PostgreSQL', exact: true }).click();
  await page.getByRole('button', { name: 'New connection', exact: true }).click();
  const connection = page.getByRole('dialog', { name: 'Connect to PostgreSQL', exact: true });
  await connection.getByLabel('Connection source').selectOption('managed');
  await connection.getByLabel('Connect to this database').check();
  await connection.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.getByLabel('PostgreSQL schema', { exact: true })).toBeEnabled();
  const session = await page.getByLabel('PostgreSQL connection', { exact: true }).inputValue();
  await page.getByRole('tab', { name: 'SQL editor', exact: true }).click();
  await page.getByRole('button', { name: 'Run SQL', exact: true }).click();
  await expect(page.getByRole('region', { name: 'SQL result table', exact: true })).toContainText('9007199254740993');
  expect((await jobs()).jobs[0]).toMatchObject({ jobId: original, active: true });

  await page.getByRole('button', { name: 'Node Projects', exact: true }).click();
  await page.getByRole('button', { name: 'View setup for combined-fixture', exact: true }).click();
  await wizard.getByRole('button', { name: 'Cancel setup', exact: true }).click();
  await expect(wizard.getByRole('status').first()).toContainText('Setup cancelled');
  await wizard.getByRole('button', { name: 'Hide setup', exact: true }).click();
  const snapshot = await jobs();
  expect(snapshot.jobs).toHaveLength(1);
  expect(snapshot.jobs[0]).toMatchObject({ jobId: original, active: false, installation: { state: 'cancelled' } });

  await page.getByRole('button', { name: 'Browse Data', exact: true }).click();
  await expect(page.getByLabel('PostgreSQL connection', { exact: true })).toHaveValue(session);
  await expect(page.getByRole('region', { name: 'SQL result table', exact: true })).toContainText('9007199254740993');
  await page.getByRole('button', { name: 'Disconnect', exact: true }).click();
});
