import { useState } from 'react';
import { authConfigured } from './config';

const messages = {
  AuthNotConfiguredException: 'SafeRoad sign-in is unavailable. Contact support.',
  CodeDeliveryFailureException: 'The code could not be delivered. Check your email address and try again.',
  CodeMismatchException: 'That code is incorrect. Check the email and try again.',
  ExpiredCodeException: 'That code has expired. Request a new code and try again.',
  ForbiddenException: 'The request was blocked. Contact support if this continues.',
  InvalidParameterException: 'Check your entries and try again.',
  InvalidPasswordException: 'Use a longer password that meets SafeRoad’s password requirements.',
  LimitExceededException: 'Too many attempts. Wait a few minutes and try again.',
  TooManyFailedAttemptsException: 'Too many attempts. Wait a few minutes and try again.',
  TooManyRequestsException: 'Too many requests. Wait a few minutes and try again.',
  NetworkError: 'Could not reach SafeRoad sign-in. Check your connection and try again.',
  NotAuthorizedException: 'The information entered could not be accepted. Check it and try again.',
  PasswordHistoryPolicyViolationException: 'Choose a password you have not used recently.',
  PasswordResetRequiredException: 'Reset your password before signing in.',
  SignInException: 'Your sign-in challenge expired. Return to login and try again.',
  UserNotConfirmedException: 'Verify your email before continuing.',
  UserNotFoundException: 'The information entered could not be accepted. Check it and try again.',
  UsernameExistsException: 'Try signing in or resetting your password if you already have an account.'
};

export function useAuthAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function run(action) {
    if (busy) return;
    setError('');
    if (!authConfigured) {
      setError(messages.AuthNotConfiguredException);
      return;
    }

    setBusy(true);
    try {
      await action();
    } catch (err) {
      const name = err?.name;
      setError(Object.hasOwn(messages, name) ? messages[name] : 'Something went wrong. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  return { busy, error, setError, run };
}
