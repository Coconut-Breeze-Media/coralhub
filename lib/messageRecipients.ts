/** A direct-message recipient must be another identified account. */
export function isMessageRecipient(id: unknown, currentUserId: number | null | undefined): id is number {
  return Number.isInteger(id) && Number(id) > 0 && Number.isInteger(currentUserId) && Number(currentUserId) > 0 && id !== currentUserId;
}

/** Validate before probing either messaging backend or creating a thread. */
export function validateNewMessageRecipients(recipients: number[], currentUserId: number | null): number[] {
  if (!currentUserId || !Number.isInteger(currentUserId) || currentUserId <= 0) {
    throw new Error('Your account could not be verified. Please sign in again.');
  }
  if (recipients.includes(currentUserId)) throw new Error('You cannot message your own account.');
  if (!recipients.length || recipients.some((id) => !isMessageRecipient(id, currentUserId))) {
    throw new Error('Please choose a valid recipient.');
  }
  return [...new Set(recipients)];
}
