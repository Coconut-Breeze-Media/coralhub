import assert from 'node:assert/strict';
import { isMessageRecipient, validateNewMessageRecipients } from '../lib/messageRecipients.ts';

assert.equal(isMessageRecipient(12, 12), false);
assert.equal(isMessageRecipient(13, 12), true);
assert.equal(isMessageRecipient(13, null), false);
assert.equal(isMessageRecipient(undefined, 12), false);
assert.equal(isMessageRecipient(0, 12), false);
assert.equal(isMessageRecipient(-1, 12), false);
assert.equal(isMessageRecipient(1.5, 12), false);
assert.equal(isMessageRecipient('13', 12), false);

// Reject the whole operation rather than silently removing the current user
// from a mixed recipient list and sending to a different audience.
assert.throws(() => validateNewMessageRecipients([12], 12), /own account/);
assert.throws(() => validateNewMessageRecipients([13, 12], 12), /own account/);
assert.throws(() => validateNewMessageRecipients([13], null), /sign in again/);
assert.throws(() => validateNewMessageRecipients([], 12), /valid recipient/);
assert.throws(() => validateNewMessageRecipients([NaN], 12), /valid recipient/);
assert.throws(() => validateNewMessageRecipients([0], 12), /valid recipient/);
assert.throws(() => validateNewMessageRecipients([1.5], 12), /valid recipient/);
assert.deepEqual(validateNewMessageRecipients([13, 13, 14], 12), [13, 14]);
console.log('ok - message recipient validation');
