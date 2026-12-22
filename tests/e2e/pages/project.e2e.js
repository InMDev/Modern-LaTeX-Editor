import { test } from '@playwright/test';
import { runProjectJourney } from '../../support/projectJourney';

test('project folder, recovery, included files and images build under the Pages subpath', runProjectJourney);
