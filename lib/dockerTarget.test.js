'use strict';
const { expect } = require('chai');
const { resolveManagedTarget, isLocalHost, isLoopbackEndpoint } = require('./dockerTarget');

describe('dockerTarget', () => {
    describe('isLocalHost', () => {
        it('treats empty, localhost and loopback as local', () => {
            for (const h of [undefined, '', 'localhost', '127.0.0.1', '127.1.2.3', '::1', '[::1]']) {
                expect(isLocalHost(h), String(h)).to.equal(true);
            }
        });
        it('treats other hosts as remote', () => {
            expect(isLocalHost('203.0.113.7')).to.equal(false);
            expect(isLocalHost('docker.example.invalid')).to.equal(false);
        });
    });

    describe('isLoopbackEndpoint', () => {
        it('detects loopback endpoints', () => {
            expect(isLoopbackEndpoint('localhost:50051')).to.equal(true);
            expect(isLoopbackEndpoint('127.0.0.1:50051')).to.equal(true);
            expect(isLoopbackEndpoint('[::1]:50051')).to.equal(true);
            expect(isLoopbackEndpoint('192.168.1.20:50051')).to.equal(false);
        });
    });

    describe('resolveManagedTarget', () => {
        it('keeps the loopback default for auto-detected local Docker', () => {
            const r = resolveManagedTarget({ grpcEndpoint: 'whatever:1' }, undefined);
            expect(r).to.include({ remote: false, grpcEndpoint: '127.0.0.1:50051' });
            expect(r.error).to.equal(undefined);
        });
        it('keeps the loopback default for a local Docker API URL', () => {
            const r = resolveManagedTarget({ grpcEndpoint: '10.0.0.5:50051' }, { host: '127.0.0.1' });
            expect(r).to.include({ remote: false, grpcEndpoint: '127.0.0.1:50051' });
        });
        it('enforces the loopback bind for local hosts and flags a stale value', () => {
            const r = resolveManagedTarget({ dockerGrpcBind: '0.0.0.0' }, undefined);
            expect(r).to.include({ bind: '127.0.0.1', resetBind: true });
            expect(resolveManagedTarget({}, { host: 'localhost' }).resetBind).to.equal(false);
            expect(resolveManagedTarget({ dockerGrpcBind: '127.0.0.1' }, undefined).resetBind).to.equal(false);
        });
        it('treats the machine own LAN address as remote, like the admin UI', () => {
            expect(isLocalHost('192.168.1.5')).to.equal(false);
        });
        it('uses the configured endpoint for a remote host', () => {
            const r = resolveManagedTarget(
                { grpcEndpoint: '203.0.113.7:50051', dockerGrpcBind: '0.0.0.0' },
                { host: '203.0.113.7' },
            );
            expect(r).to.deep.equal({ remote: true, grpcEndpoint: '203.0.113.7:50051', bind: '0.0.0.0', warnings: [] });
        });
        it('rejects a non-IPv4 bind address for remote hosts', () => {
            for (const bind of ['::1', 'myhost', '192.168.1.x', '256.1.1.1', '1.2.3']) {
                const r = resolveManagedTarget(
                    { grpcEndpoint: '203.0.113.7:50051', dockerGrpcBind: bind },
                    { host: '203.0.113.7' },
                );
                expect(r.error, bind).to.match(/Invalid gRPC bind address/);
            }
        });
        it('warns for a remote host with loopback bind', () => {
            const r = resolveManagedTarget({ grpcEndpoint: '203.0.113.7:50051' }, { host: '203.0.113.7' });
            expect(r.warnings).to.have.length(1);
            expect(r.warnings[0]).to.contain('not reachable');
        });
        it('warns when the remote endpoint port is not 50051', () => {
            const r = resolveManagedTarget(
                { grpcEndpoint: '203.0.113.7:6000', dockerGrpcBind: '0.0.0.0' },
                { host: '203.0.113.7' },
            );
            expect(r.warnings).to.have.length(1);
            expect(r.warnings[0]).to.contain('port');
        });
        it('reports an error for a remote host without a reachable endpoint', () => {
            expect(resolveManagedTarget({ grpcEndpoint: '' }, { host: '203.0.113.7' }).error).to.be.a('string');
            expect(resolveManagedTarget({ grpcEndpoint: 'localhost:50051' }, { host: '203.0.113.7' }).error).to.be.a(
                'string',
            );
        });
    });
});
