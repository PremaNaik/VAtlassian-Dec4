import ForgeResolver from '@forge/resolver';
import { testDashboardSummary } from '../usecases/testDashboard.js';
import { wrapWithHarness } from '../lib/harnessLogger.js';

const Resolver = ForgeResolver.default ?? ForgeResolver;
const resolver = new Resolver();
resolver.define('tmdash:summary', testDashboardSummary);

export const handler = wrapWithHarness(resolver.getDefinitions(), { resolverName: 'testDashboard' });
