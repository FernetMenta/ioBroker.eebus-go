'use strict';
const { expect } = require('chai');
const { registerManagedContainerPorts } = require('./usedResources');

function fakeAdapter() {
    const calls = [];
    return {
        calls,
        supportsFeature: () => true,
        registerUsedResource: async (type, data) => calls.push([type, data]),
        log: { warn: () => {} },
    };
}

describe('registerManagedContainerPorts', () => {
    it('reports gRPC and service port for a local Docker host', async () => {
        const a = fakeAdapter();
        await registerManagedContainerPorts(a, false, 4715);
        expect(a.calls).to.deep.equal([
            ['tcpPort', { port: 50051, bind: '127.0.0.1' }],
            ['tcpPort', { port: 4715 }],
        ]);
    });
    it('reports nothing for a remote Docker host', async () => {
        const a = fakeAdapter();
        await registerManagedContainerPorts(a, true, 4715);
        expect(a.calls).to.deep.equal([]);
    });
});
