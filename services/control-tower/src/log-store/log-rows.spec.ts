import {
  consoleRow,
  databaseRow,
  httpRow,
  messageRow,
  testExecutionRow,
} from './log-rows';

describe('log rows', () => {
  const at = '2026-12-12T10:00:00.123Z';
  const atMs = Date.parse(at);

  describe('httpRow', () => {
    it('keeps every field, JSON serialized and times in ms', () => {
      expect(
        httpRow({
          logId: 'log-1',
          instanceId: 'inst-1',
          instanceItemId: 'item-1',
          method: 'GET',
          url: '/api/test',
          statusCode: 200,
          requestBody: { key: 'value' },
          responseBody: { result: 'ok' },
          requestHeaders: { 'content-type': 'application/json' },
          responseHeaders: { 'x-id': '1' },
          isMocked: false,
          timestamp: at,
          origin: 'web',
          target: 'users-api',
          targetId: 'item-2',
          requestSentAt: at,
          responseReceivedAt: '2026-12-12T10:00:00.223Z',
        }),
      ).toEqual({
        logId: 'log-1',
        instanceId: 'inst-1',
        instanceItemId: 'item-1',
        method: 'GET',
        url: '/api/test',
        statusCode: 200,
        requestBody: '{"key":"value"}',
        responseBody: '{"result":"ok"}',
        requestHeaders: '{"content-type":"application/json"}',
        responseHeaders: '{"x-id":"1"}',
        isMocked: false,
        origin: 'web',
        target: 'users-api',
        targetId: 'item-2',
        requestSentAt: atMs,
        responseReceivedAt: atMs + 100,
        timestamp: atMs,
      });
    });

    it('sets absent optional fields to null and the time to now', () => {
      const before = Date.now();
      const row = httpRow({ instanceId: 'inst-1', method: 'GET', url: '/' });
      expect(row).toMatchObject({
        logId: null,
        instanceItemId: null,
        statusCode: null,
        requestBody: null,
        responseBody: null,
        requestHeaders: null,
        responseHeaders: null,
        isMocked: null,
        origin: null,
        target: null,
        targetId: null,
        requestSentAt: null,
        responseReceivedAt: null,
      });
      expect(row.timestamp).toBeGreaterThanOrEqual(before);
    });

    it('treats an unreadable time as now', () => {
      const before = Date.now();
      const row = httpRow({
        instanceId: 'inst-1',
        method: 'GET',
        url: '/',
        timestamp: 'not a time',
      });
      expect(row.timestamp).toBeGreaterThanOrEqual(before);
    });
  });

  it('consoleRow', () => {
    expect(
      consoleRow({
        instanceId: 'inst-1',
        level: 'WARN',
        message: 'disk almost full',
        timestamp: at,
      }),
    ).toEqual({
      instanceId: 'inst-1',
      instanceItemId: null,
      level: 'WARN',
      message: 'disk almost full',
      timestamp: atMs,
    });
  });

  describe('databaseRow', () => {
    const base = {
      instanceId: 'inst-1',
      databaseName: 'users-db',
      query: 'SELECT 1',
      success: true,
    };

    it.each([
      ['postgres', 'postgresql'],
      ['mariadb', 'mysql'],
      ['MongoDB', 'mongodb'],
    ])('normalizes %s to %s', (given, stored) => {
      expect(databaseRow({ ...base, databaseType: given }).databaseType).toBe(
        stored,
      );
    });

    it('serializes params and data, and nulls what is absent', () => {
      expect(
        databaseRow({
          ...base,
          databaseType: 'postgres',
          params: [1],
          data: [{ id: 1 }],
        } as any),
      ).toMatchObject({
        params: '[1]',
        data: '[{"id":1}]',
        logId: null,
        instanceItemId: null,
        rowsAffected: null,
        error: null,
        duration: null,
      });
      expect(
        databaseRow({ ...base, databaseType: 'postgres', data: null } as any)
          .data,
      ).toBeNull();
    });
  });

  it('messageRow', () => {
    expect(
      messageRow({
        instanceId: 'inst-1',
        brokerType: 'amqp',
        brokerName: 'events',
        operation: 'publish',
        body: { orderId: 7 },
        metadata: { routingKey: 'orders' },
        timestamp: at,
      }),
    ).toMatchObject({
      body: '{"orderId":7}',
      metadata: '{"routingKey":"orders"}',
      contentType: null,
      logId: null,
      timestamp: atMs,
    });
  });

  describe('testExecutionRow', () => {
    it('defaults variables to {} and absent fields to null', () => {
      expect(
        testExecutionRow({
          instanceId: 'inst-1',
          eventType: 'REQUEST_SKIPPED',
          message: 'Step 2 skipped',
          stepIndex: 2,
        }),
      ).toMatchObject({
        stepIndex: 2,
        subActionIndex: null,
        subStepIndex: null,
        actionType: null,
        selector: null,
        duration: null,
        error: null,
        errorType: null,
        variables: '{}',
      });
    });

    it('keeps given variables', () => {
      expect(
        testExecutionRow({
          instanceId: 'inst-1',
          eventType: 'STEP_COMPLETED',
          message: 'done',
          variables: { userId: 'u-1' },
        }).variables,
      ).toBe('{"userId":"u-1"}');
    });
  });
});
