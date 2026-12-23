import { test } from '@playwright/test';
import { policyJourneys } from '../../support/policyJourney.js';

policyJourneys(test);
