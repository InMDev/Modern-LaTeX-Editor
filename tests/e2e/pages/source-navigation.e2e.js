import { test } from '@playwright/test';
import { sourceNavigationJourneys } from '../../support/sourceNavigationJourney.js';

sourceNavigationJourneys(test, process.env.TEXURE_PAGES_BASE_PATH || '/Modern-LaTeX-Editor/');
