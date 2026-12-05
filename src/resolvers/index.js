
import resolverPackage from '@forge/resolver';
import api, { route } from '@forge/api';

import {
  listProjectOperationalEvents,
} from '../services/operational-events.js';

// Forge's bundler exposes the constructor as the default export. Node's
// CommonJS interop wraps that constructor one level deeper; normalize both
// shapes so the resolver module can also be imported by the test runner.
const Resolver = resolverPackage.default ?? resolverPackage;
const resolver = new Resolver();

resolver.define('getText', (req) => {
  console.log('getText resolver invoked.');
  return 'Hello, world!';
});

// Read the event journal only for a project the invoking user
// is authorized to browse.
resolver.define(
  'getProjectOperationalEvents',
  async (req) => {
    try {
      const actor = req.context?.accountId;

      const projectKey =
        req.context?.extension?.project?.key ||
        req.context?.extension?.projectKey ||
        req.payload?.projectKey;

      if (!actor) {
        throw new Error(
          'Unable to identify the invoking Atlassian user.'
        );
      }

      if (
        typeof projectKey !== 'string' ||
        !/^[A-Z][A-Z0-9_]*$/.test(projectKey)
      ) {
        throw new Error(
          'The current Jira project context is unavailable.'
        );
      }

      // A client-supplied project key is not authorization.
      // Verify Browse Projects permission for the current user.
      const permissionResponse = await api.asUser().requestJira(
        route`/rest/api/3/mypermissions?projectKey=${projectKey}&permissions=BROWSE_PROJECTS`,
        {
          headers: {
            Accept: 'application/json',
          },
        }
      );

      if (!permissionResponse.ok) {
        throw new Error(
          `Unable to verify project access. HTTP ${permissionResponse.status}.`
        );
      }

      const permissionResult = await permissionResponse.json();

      const canBrowseProject =
        permissionResult?.permissions?.BROWSE_PROJECTS
          ?.havePermission === true;

      if (!canBrowseProject) {
        throw new Error(
          'You do not have permission to view this project’s operational events.'
        );
      }

      const requestedLimit = Number(req.payload?.limit);
      const limit = Number.isInteger(requestedLimit)
        ? Math.min(Math.max(requestedLimit, 1), 100)
        : 25;
      const cursor = typeof req.payload?.cursor === 'string'
        ? req.payload.cursor
        : null;

      return await listProjectOperationalEvents(projectKey, {
        cursor,
        limit,
      });
    } catch (error) {
      console.error(
        'getProjectOperationalEvents failed:',
        error?.message || 'Unknown error'
      );

      return {
        success: false,
        events: [],
        message:
          error.message ||
          'Unable to retrieve project operational events.',
      };
    }
  }
);

export const handler = resolver.getDefinitions();

