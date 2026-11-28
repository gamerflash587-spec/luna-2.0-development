import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isWithinQuietHours } from '../src/utils/proactive';

test('proactive quiet hours cover midnight correctly', () => {
  assert.equal(isWithinQuietHours(new Date(2026, 10, 14, 23, 30), '22:00', '08:00'), true);
  assert.equal(isWithinQuietHours(new Date(2026, 10, 14, 7, 59), '22:00', '08:00'), true);
  assert.equal(isWithinQuietHours(new Date(2026, 10, 14, 8, 0), '22:00', '08:00'), false);
  assert.equal(isWithinQuietHours(new Date(2026, 10, 14, 12, 0), '22:00', '08:00'), false);
});

test('invalid quiet-hour preferences fail closed', () => {
  assert.equal(isWithinQuietHours(new Date(2026, 10, 14, 12, 0), '25:00', '08:00'), true);
});

test('matching quiet-hour times mean no quiet period', () => {
  assert.equal(isWithinQuietHours(new Date(2026, 10, 14, 12, 0), '08:00', '08:00'), false);
});
