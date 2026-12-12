import { runTests } from './harness.js';
import './state.test.js';
import './episodes.test.js';
import './api.test.js';
import './render.test.js';
import './ui.test.js';
import './sw.test.js';

await runTests();
