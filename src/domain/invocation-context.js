// Finds the Atlassian account of the user who invoked a Forge function.
//
// Forge passes the user in different places depending on how the function
// was called:
//   - Rovo actions and other function modules: context.principal.accountId
//     (see https://developer.atlassian.com/platform/forge/function-reference/arguments/)
//   - UI resolvers: @forge/resolver copies it to context.accountId
//
// The handlers in src/index.js were written against the resolver shape, so
// every Rovo action failed with "Unable to identify the invoking Atlassian
// user". Normalizing here keeps one rule for both shapes.
//
// The account ID is never taken from the action payload: Rovo fills inputs
// from the conversation, so they must not be trusted for authorization.
//
// During admin impersonation ("Log in as user"), principal is the impersonated
// user and actorAccountId is the admin. The impersonated user is the one
// acting in the product, so principal is used, matching Forge's definition.

export function getInvokingAccountId(context) {
  const fromPrincipal = context?.principal?.accountId;

  if (typeof fromPrincipal === 'string' && fromPrincipal.length > 0) {
    return fromPrincipal;
  }

  const fromResolver = context?.accountId;

  if (typeof fromResolver === 'string' && fromResolver.length > 0) {
    return fromResolver;
  }

  return null;
}

// Returns a context with accountId set, so existing `context.accountId`
// checks work for both shapes. A context without a user is returned
// unchanged, so the callers' existing "unable to identify" checks still
// reject it.
export function normalizeInvocationContext(context) {
  const accountId = getInvokingAccountId(context);

  if (!accountId) {
    return context;
  }

  return { ...context, accountId };
}
