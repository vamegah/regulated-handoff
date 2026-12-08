
import api, { route } from '@forge/api';
import {
    buildPageBody,
    normalizeRegulationTags,
    toSiteConfluencePath,
    validatePageId,
    validateSpaceId,
} from '../domain/confluence-content.js';

// Keep the renderer available to previews and synchronization callers.
export { renderHandoverPageBody } from '../domain/confluence-content.js';

const requestConfluenceAsUser = (...args) =>
    api.asUser().requestConfluence(...args);

// Creates a Confluence draft. The caller must first confirm the destination.
export async function createHandoverDraft({
    record,
    spaceId,
    regulationTags,
}, {
    requestConfluence = requestConfluenceAsUser,
    routeBuilder = route,
    logger = console,
} = {}) {
    const validSpaceId = validateSpaceId(spaceId);
    const tags = normalizeRegulationTags(regulationTags);

    const title = `Expert Handover - ${record.issueKey}`;

    const payload = {
        spaceId: validSpaceId,
        status: 'draft',
        title,
        body: {
            representation: 'storage',
            value: buildPageBody(record, tags),
        },
    };

    const response = await requestConfluence(
        routeBuilder`/wiki/api/v2/pages`,
        {
            method: 'POST',
            headers: {
                Accept: 'application/json',
                'Content-Type': 'application/json',
            },
            body: JSON.stringify(payload),
        }
    );

    if (!response.ok) {
        const errorBody = await response.text();

        logger.error(
            'Confluence draft creation failed:',
            response.status,
            errorBody
        );

        throw new Error(
            `Confluence could not create the draft. HTTP ${response.status}.`
        );
    }

    const page = await response.json();

    return {
        pageId: page.id,
        title: page.title,
        status: page.status,
        spaceId: page.spaceId,
        version: page.version?.number ?? null,
        // Stored as a same-site /wiki path so links work from Jira.
        webUrl: toSiteConfluencePath(page._links?.webui),
        regulationTags: tags,
    };
}

// Retrieve the existing draft and its storage-format body.
// get-draft=true is important: synchronization must inspect the draft,
// not silently substitute the published/current page.
export async function getHandoverConfluencePage(pageId, {
    requestConfluence = requestConfluenceAsUser,
    routeBuilder = route,
    logger = console,
} = {}) {
    const validPageId = validatePageId(pageId);

    const response = await requestConfluence(
        routeBuilder`/wiki/api/v2/pages/${validPageId}?body-format=storage&get-draft=true`,
        {
            headers: {
                Accept: 'application/json',
            },
        }
    );

    if (!response.ok) {
        const details = await response.text();

        logger.error(
            'Confluence page retrieval failed:',
            validPageId,
            response.status,
            details
        );

        throw new Error(
            `Unable to retrieve the Confluence page. HTTP ${response.status}.`
        );
    }

    return response.json();
}

// Update the existing page only. The caller supplies the exact page
// version observed during preview. Confluence also enforces version
// conflicts on the update endpoint.
export async function updateHandoverConfluenceDraft({
    page,
    expectedVersion,
    body,
    versionMessage,
}, {
    requestConfluence = requestConfluenceAsUser,
    routeBuilder = route,
    logger = console,
} = {}) {
    const pageId = validatePageId(page?.id);

    if (
        !Number.isInteger(expectedVersion) ||
        expectedVersion < 1
    ) {
        throw new Error('A valid expected Confluence version is required.');
    }

    if (Number(page?.version?.number) !== expectedVersion) {
        throw new Error(
            'The Confluence page changed after preview. Retrieve a new preview before synchronizing.'
        );
    }

    if (page.status !== 'draft') {
        throw new Error(
            'The linked Confluence page is not a draft. Synchronization will not modify a published page.'
        );
    }

    const payload = {
        id: pageId,
        status: 'draft',
        title: page.title,
        spaceId: String(page.spaceId),
        body: {
            representation: 'storage',
            value: body,
        },
        version: {
            // Confluence keeps a draft at one version and rejects any other
            // number ("DRAFT pages do not support multiple versions.
            // Expected version: [1]"). Only drafts are ever updated here.
            number: expectedVersion,
            message: versionMessage,
            minorEdit: false,
        },
    };

    const response = await requestConfluence(
        routeBuilder`/wiki/api/v2/pages/${pageId}`,
        {
            method: 'PUT',
            headers: {
                Accept: 'application/json',
                'Content-Type': 'application/json',
            },
            body: JSON.stringify(payload),
        }
    );

    if (!response.ok) {
        const details = await response.text();

        logger.error(
            'Confluence draft synchronization failed:',
            pageId,
            response.status,
            details
        );

        throw new Error(
            `Confluence rejected the draft synchronization. HTTP ${response.status}.`
        );
    }

    return response.json();
}
