/**
 * Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
 * SPDX-License-Identifier: MIT-0
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy of this
 * software and associated documentation files (the "Software"), to deal in the Software
 * without restriction, including without limitation the rights to use, copy, modify,
 * merge, publish, distribute, sublicense, and/or sell copies of the Software, and to
 * permit persons to whom the Software is furnished to do so.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED,
 * INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A
 * PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT
 * HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION
 * OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE
 * SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
 */

import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, Logger } from '@nestjs/common';
import request from 'supertest';
import { AppModule } from './../src/app.module';
import { StartedTestContainer, Wait } from 'testcontainers';
import { GenericContainer } from 'testcontainers';
import { ConfigModule } from '@nestjs/config';

jest.setTimeout(30000); // 30 seconds

describe('AppController (e2e)', () => {
  let app: INestApplication;
  let redisContainer: StartedTestContainer;

  beforeAll(async () => {
    redisContainer = await new GenericContainer('redis:6.0-alpine')
      .withExposedPorts(6379)
      .withStartupTimeout(20000) // 20 seconds startup timeout
      .withWaitStrategy(Wait.forLogMessage('Ready to accept connections'))
      .start();

    const redisPort = redisContainer.getMappedPort(6379);
    const redisHost = redisContainer.getHost();

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          load: [
            () => ({
              persistence: {
                provider: 'redis',
                redis: {
                  url: `redis://${redisHost}:${redisPort}`,
                },
              },
            }),
          ],
        }),
        AppModule,
      ],
    }).compile();

    app = moduleFixture.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app.close();
    await redisContainer.stop();
  });

  it('/health (GET)', () => {
    return request(app.getHttpServer()).get('/health').expect(200);
  });

  it.each([
    {
      path: '/checkout/private-customer',
      expectedLog: /^GET \/checkout\/:customerId 404 /,
    },
    {
      path: '/checkout/private-customer/unknown',
      expectedLog: /^GET \S+ 404 /,
    },
  ])('keeps shopper data out of access logs for $path', async (example) => {
    const log = jest.spyOn(Logger.prototype, 'log');
    try {
      const response = await request(app.getHttpServer())
        .get(example.path)
        .query({ ref: 'private-query' })
        .set('User-Agent', 'private-agent')
        .set('X-Request-Id', 'private-id')
        .expect('X-Request-Id', /^[0-9a-f-]{36}$/)
        .expect(404);

      expect(log).toHaveBeenCalledWith(
        expect.stringMatching(example.expectedLog),
      );
      expect(log).toHaveBeenCalledWith(
        expect.stringContaining(`requestId=${response.headers['x-request-id']}`),
      );
      expect(JSON.stringify(log.mock.calls)).not.toContain('private-');
    } finally {
      log.mockRestore();
    }
  });

  it('/checkout/test124 (POST)', () => {
    return request(app.getHttpServer())
      .post('/checkout/test124/update')
      .send(valid)
      .expect(201);
  });
});

const valid = {
  customerEmail: 'asdasd@asdasd.com',
  items: [
    {
      id: 'a1',
      name: 'A1',
      quantity: 1,
      unitCost: 123,
    },
    {
      id: 'b1',
      name: 'B1',
      quantity: 1,
      unitCost: 123,
    },
  ],
  shippingAddress: {
    firstName: 'John',
    lastName: 'Doe',
    address1: '999 Main St.',
    address2: '#123',
    city: 'Sometown',
    state: 'AB',
    zip: '12345',
  },
  subtotal: 492,
};
