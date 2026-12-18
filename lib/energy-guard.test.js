'use strict';

const chai = require('chai');
const sinonChai = require('sinon-chai');
const sinon = require('sinon');
const { EebusEnergyGuard, ManualEnergyGuard } = require('./energy-guard');

chai.use(sinonChai);
const { expect } = chai;

/**
 * Create a mock ioBroker adapter with stubbed async methods.
 */
function createMockAdapter() {
    return {
        extendObjectAsync: sinon.stub().resolves(),
        setStateAsync: sinon.stub().resolves(),
        getStateAsync: sinon.stub().resolves(null),
        setTimeout: (cb, ms) => setTimeout(cb, ms),
        clearTimeout: timer => clearTimeout(timer),
        setInterval: (cb, ms) => setInterval(cb, ms),
        clearInterval: timer => clearInterval(timer),
        log: {
            debug: sinon.stub(),
            info: sinon.stub(),
            warn: sinon.stub(),
            error: sinon.stub(),
        },
    };
}

describe('BaseEnergyGuard (via EebusEnergyGuard)', () => {
    let adapter;
    let guard;

    beforeEach(() => {
        adapter = createMockAdapter();
        guard = new EebusEnergyGuard(adapter, 'TestGuard', 'abc123def456', 60);
    });

    describe('calculateLimit()', () => {
        it('should return effectivePct * totalLimit / 100 when greater than failsafeLimit', () => {
            // failsafeLimit defaults to 0, so 50% of 32000 = 16000
            const result = guard.calculateLimit(32000, 50);
            expect(result).to.equal(16000);
        });

        it('should return failsafeLimit when it exceeds the percentage-based calculation', async () => {
            await guard.setFailsafeLimit(5000);
            const result = guard.calculateLimit(32000, 10);
            expect(result).to.equal(5000);
        });

        it('should return failsafeLimit when effectivePct is 0', async () => {
            await guard.setFailsafeLimit(4200);
            const result = guard.calculateLimit(32000, 0);
            expect(result).to.equal(4200);
        });

        it('should return totalLimit when effectivePct is 100 and failsafeLimit is small', async () => {
            await guard.setFailsafeLimit(100);
            const result = guard.calculateLimit(32000, 100);
            expect(result).to.equal(32000);
        });
    });

    describe('createObjects()', () => {
        it('should create channel and all base state objects', async () => {
            await guard.createObjects();

            expect(adapter.extendObjectAsync.callCount).to.equal(10);

            const paths = adapter.extendObjectAsync.args.map(args => args[0]);
            expect(paths).to.include('EnergyGuards.Guard_TestGuard');
            expect(paths).to.include('EnergyGuards.Guard_TestGuard.percentage');
            expect(paths).to.include('EnergyGuards.Guard_TestGuard.currentLimit');
            expect(paths).to.include('EnergyGuards.Guard_TestGuard.lastHeartbeat');
            expect(paths).to.include('EnergyGuards.Guard_TestGuard.failsafeLimit');
            expect(paths).to.include('EnergyGuards.Guard_TestGuard.eebusConnected');
            expect(paths).to.include('EnergyGuards.Guard_TestGuard.nominalMax');
            expect(paths).to.include('EnergyGuards.Guard_TestGuard.failsafeDuration');
        });

        it('should set percentage as writable with role=level', async () => {
            await guard.createObjects();

            const pctCall = adapter.extendObjectAsync.args.find(a => a[0].endsWith('.percentage'));
            expect(pctCall[1].common.write).to.equal(true);
            expect(pctCall[1].common.role).to.equal('level');
            expect(pctCall[1].common.def).to.equal(0);
        });
    });

    describe('applyLimit()', () => {
        it('should store the calculated limit and update currentLimit state', async () => {
            await guard.applyLimit(32000, 50);

            expect(guard.currentLimit).to.equal(16000);
            expect(adapter.setStateAsync).to.have.been.calledWith(
                'EnergyGuards.Guard_TestGuard.currentLimit',
                16000,
                true,
            );
        });
    });

    describe('deactivateLimit()', () => {
        it('should set currentLimit=0', async () => {
            await guard.applyLimit(32000, 50);
            await guard.deactivateLimit();

            expect(guard.currentLimit).to.equal(0);
            expect(adapter.setStateAsync).to.have.been.calledWith('EnergyGuards.Guard_TestGuard.currentLimit', 0, true);
        });
    });

    describe('getPercentage()', () => {
        it('should return the percentage value from ioBroker state', async () => {
            adapter.getStateAsync.resolves({ val: 75 });
            const pct = await guard.getPercentage();
            expect(pct).to.equal(75);
        });

        it('should return 0 if state is null', async () => {
            adapter.getStateAsync.resolves(null);
            const pct = await guard.getPercentage();
            expect(pct).to.equal(0);
        });

        it('should return 0 if getStateAsync throws', async () => {
            adapter.getStateAsync.rejects(new Error('fail'));
            const pct = await guard.getPercentage();
            expect(pct).to.equal(0);
        });
    });

    describe('updateHeartbeat()', () => {
        it('should set lastHeartbeat state with a timestamp', async () => {
            const before = Date.now();
            await guard.updateHeartbeat();
            const after = Date.now();

            const call = adapter.setStateAsync.args.find(a => a[0].endsWith('.lastHeartbeat'));
            expect(call).to.exist;
            expect(call[1]).to.be.at.least(before);
            expect(call[1]).to.be.at.most(after);
        });
    });
});

describe('EebusEnergyGuard', () => {
    let adapter;
    let guard;

    beforeEach(() => {
        adapter = createMockAdapter();
        guard = new EebusEnergyGuard(adapter, 'WallBox', 'ski123456789012345678901234567890abcdef01', 60);
    });

    it('should return configured SKI via getter', () => {
        expect(guard.ski).to.equal('ski123456789012345678901234567890abcdef01');
    });

    describe('setConnected()', () => {
        it('should not set connected=true if no heartbeat received', async () => {
            await guard.setConnected(true);
            expect(guard.isConnected()).to.equal(false);
            expect(adapter.setStateAsync).to.not.have.been.called;
        });

        it('should set connected=false regardless of heartbeat state', async () => {
            // First connect via heartbeat
            await guard.handleHeartbeat();
            expect(guard.isConnected()).to.equal(true);
            // Now disconnect
            await guard.setConnected(false);
            expect(guard.isConnected()).to.equal(false);
            expect(adapter.setStateAsync).to.have.been.calledWith(
                'EnergyGuards.Guard_WallBox.eebusConnected',
                false,
                true,
            );
        });

        it('should set connected=true after heartbeat is received', async () => {
            await guard.handleHeartbeat();
            expect(guard.isConnected()).to.equal(true);
        });
    });

    describe('handleHeartbeat()', () => {
        it('should mark as connected and update heartbeat timestamp', async () => {
            await guard.handleHeartbeat();
            expect(guard.isConnected()).to.equal(true);
            const hbCall = adapter.setStateAsync.args.find(a => a[0].endsWith('.lastHeartbeat'));
            expect(hbCall).to.exist;
        });
    });

    describe('heartbeat timeout and recovery', () => {
        let client;
        beforeEach(async () => {
            client = {};
            for (const m of ['StartHeartbeat', 'StopHeartbeat', 'WriteConsumptionLimit']) {
                client[m] = sinon.stub().callsFake((_req, _opts, cb) => cb(null, {}));
            }
            client.close = sinon.stub();
            await guard.assignUseCaseClient(client, 'inst1', 'abc123def456', [1, 1]);
            guard.clearHeartbeatTimer();
            client.StartHeartbeat.resetHistory();
        });
        it('should stop the EG heartbeat and mark disconnected on timeout, keeping the client', async () => {
            await guard.onHeartbeatTimeout();
            expect(client.StopHeartbeat).to.have.been.calledOnce;
            expect(client.close).to.not.have.been.called;
            expect(guard.heartbeatStopped).to.equal(true);
            expect(guard.isConnected()).to.equal(false);
            expect(guard.egLpcClient).to.equal(client);
        });
        it('should not restart the timeout timer while heartbeat is stopped and no client is bound', async () => {
            await guard.unassignUseCaseClient();
            adapter.setTimeout = sinon.stub().returns(1);
            await guard.handleHeartbeat();
            expect(adapter.setTimeout).to.not.have.been.called;
        });
        it('should restart the EG heartbeat and reconnect when a heartbeat arrives after timeout', async () => {
            await guard.onHeartbeatTimeout();
            await guard.handleHeartbeat();
            expect(client.StartHeartbeat).to.have.been.calledOnce;
            expect(guard.heartbeatStopped).to.equal(false);
            expect(guard.isConnected()).to.equal(true);
            guard.clearHeartbeatTimer();
        });
        it('should deactivate the limit after resuming so the device leaves failsafe', async () => {
            await guard.onHeartbeatTimeout();
            await guard.resumeHeartbeat();
            await guard.restoreLimitAfterResume();
            guard.clearHeartbeatTimer();
            expect(client.WriteConsumptionLimit).to.have.been.calledOnce;
            expect(client.WriteConsumptionLimit.firstCall.args[0].limit.is_active).to.equal(false);
        });
    });
    describe('unassignUseCaseClient()', () => {
        it('should reset connection state and heartbeat flag', async () => {
            await guard.handleHeartbeat();
            expect(guard.isConnected()).to.equal(true);

            await guard.unassignUseCaseClient();
            expect(guard.isConnected()).to.equal(false);
        });

        it('should prevent setConnected(true) after unassign until new heartbeat', async () => {
            await guard.handleHeartbeat();
            await guard.unassignUseCaseClient();
            await guard.setConnected(true);
            expect(guard.isConnected()).to.equal(false);
        });
    });

    describe('assignUseCaseClient()', () => {
        it('should not throw when assigning a client', () => {
            const fakeClient = { StartHeartbeat: (_req, _opts, cb) => cb(null, {}) };
            expect(() => guard.assignUseCaseClient(fakeClient)).to.not.throw();
        });
    });
});

describe('ManualEnergyGuard', () => {
    let adapter;
    let guard;

    beforeEach(() => {
        adapter = createMockAdapter();
        guard = new ManualEnergyGuard(adapter, 'HeatPump', 60);
    });

    describe('createObjects()', () => {
        it('should create base states plus heartbeat and connected states', async () => {
            await guard.createObjects();

            expect(adapter.extendObjectAsync.callCount).to.equal(7);

            const paths = adapter.extendObjectAsync.args.map(args => args[0]);
            expect(paths).to.include('EnergyGuards.Guard_HeatPump.heartbeat');
            expect(paths).to.include('EnergyGuards.Guard_HeatPump.connected');
            expect(paths).to.include('EnergyGuards.Guard_HeatPump.failsafeLimit');
        });

        it('should set heartbeat as writable with role=button', async () => {
            await guard.createObjects();

            const hbCall = adapter.extendObjectAsync.args.find(a => a[0].endsWith('.heartbeat'));
            expect(hbCall[1].common.write).to.equal(true);
            expect(hbCall[1].common.role).to.equal('button');
            expect(hbCall[1].common.type).to.equal('boolean');
        });

        it('should set connected as read-only with role=indicator.connected', async () => {
            await guard.createObjects();

            const connCall = adapter.extendObjectAsync.args.find(a => a[0].endsWith('.connected'));
            expect(connCall[1].common.write).to.equal(false);
            expect(connCall[1].common.role).to.equal('indicator.connected');
            expect(connCall[1].common.type).to.equal('boolean');
        });
    });

    describe('onHeartbeatWrite()', () => {
        it('should update the heartbeat timestamp', async () => {
            await guard.onHeartbeatWrite();
            const hbCall = adapter.setStateAsync.args.find(a => a[0].endsWith('.lastHeartbeat'));
            expect(hbCall).to.exist;
        });
    });

    describe('onConnectedWrite()', () => {
        it('should update connection state to true', async () => {
            await guard.onConnectedWrite(true);
            expect(guard.isConnected()).to.equal(true);
            expect(adapter.setStateAsync).to.have.been.calledWith('EnergyGuards.Guard_HeatPump.connected', true, true);
        });

        it('should update connection state to false', async () => {
            await guard.onConnectedWrite(true);
            await guard.onConnectedWrite(false);
            expect(guard.isConnected()).to.equal(false);
        });
    });

    describe('isConnected()', () => {
        it('should return false initially', () => {
            expect(guard.isConnected()).to.equal(false);
        });
    });
});
