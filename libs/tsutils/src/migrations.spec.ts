import { describe, expect, it } from 'vitest';
import { defineMigration, defineMigrationContext, runMigrations, selectPendingMigrations } from './migrations';
import { compareSemver } from './semver';

describe('tsutils/migrations invariants', () => {
  it('chains sequential migrations forward while keeping unreachable future migrations gated out', () => {
    // Arrange
    const testCtx = defineMigrationContext((_input: string, base) => base);
    const stepA = defineMigration(testCtx, { id: 'a', fromVersion: '0.0.0', toVersion: '0.24.0', apply() {} });
    const stepB = defineMigration(testCtx, { id: 'b', fromVersion: '0.24.0', toVersion: '0.27.0', apply() {} });
    const unreachable = defineMigration(testCtx, { id: 'c', fromVersion: '0.30.0', toVersion: '0.31.0', apply() {} });

    // Act
    const selected = selectPendingMigrations('0.0.0', '0.31.0', new Set(), [unreachable, stepB, stepA]);

    // Assert
    expect(selected.map((s) => s.id)).toEqual(['a', 'b']);
  });

  it('orders prerelease SemVer below release and executes rollback in reverse order on failure', async () => {
    // Arrange
    const events: string[] = [];
    const testCtx = defineMigrationContext((tagPrefix: string, base) => ({
      ...base,
      label: `${tagPrefix}:${base.fromVersion}->${base.toVersion}`,
    }));
    const first = defineMigration(testCtx, {
      id: 'pre-release-step',
      fromVersion: '0.1.0',
      toVersion: '0.2.0-rc.1',
      apply(ctx) {
        events.push(`apply:${ctx.label}`);
      },
      rollback(ctx) {
        events.push(`rollback:${ctx.label}`);
      },
    });
    const second = defineMigration(testCtx, {
      id: 'final-release-step',
      fromVersion: '0.1.0',
      toVersion: '0.2.0',
      apply(ctx) {
        events.push(`apply:${ctx.label}`);
        throw new Error('step-2 failed');
      },
      rollback(ctx) {
        events.push(`rollback:${ctx.label}`);
      },
    });

    // Act & Assert
    expect(compareSemver('0.2.0-rc.1', '0.2.0')).toBeLessThan(0);
    await expect(
      runMigrations(testCtx, {
        input: 'test',
        currentVersion: '0.1.0',
        targetVersion: '0.2.0',
        appliedIds: new Set(),
        migrations: [second, first],
      }),
    ).rejects.toThrow('step-2 failed');
    expect(events).toEqual([
      'apply:test:0.1.0->0.2.0-rc.1',
      'apply:test:0.2.0-rc.1->0.2.0',
      'rollback:test:0.2.0-rc.1->0.2.0',
      'rollback:test:0.1.0->0.2.0-rc.1',
    ]);
  });
});
