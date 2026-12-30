/*
 * For playwright.config.ts, which the lint lets import a test package by way of here alone. Apart
 * from the rest of what the journeys share, which knip cannot load when it reads that file.
 */
export { devices } from '@playwright/test';
