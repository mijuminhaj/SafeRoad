import { Amplify } from 'aws-amplify';

const region = import.meta.env.VITE_COGNITO_REGION?.trim();
const userPoolId = import.meta.env.VITE_COGNITO_USER_POOL_ID?.trim();
const userPoolClientId = import.meta.env.VITE_COGNITO_USER_POOL_CLIENT_ID?.trim();

export const adminGroup = import.meta.env.VITE_COGNITO_ADMIN_GROUP?.trim();
export const authConfigured = Boolean(
  region && userPoolId?.startsWith(region + '_') && userPoolClientId
);

if (authConfigured) {
  // Amplify derives the Cognito endpoint region from the user pool ID.
  Amplify.configure({
    Auth: {
      Cognito: {
        userPoolId,
        userPoolClientId,
        loginWith: { email: true },
        signUpVerificationMethod: 'code'
      }
    }
  });
}
