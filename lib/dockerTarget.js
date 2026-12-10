'use strict';

const LOCAL_GRPC_ENDPOINT = '127.0.0.1:50051';
const LOCAL_GRPC_BIND = '127.0.0.1';

/**
 * Normalize a host for comparison (lower case, no IPv6 brackets, no IPv4-mapped prefix).
 *
 * @param {string} host - host name or IP
 */
function normalizeHost(host) {
    return String(host || '')
        .trim()
        .toLowerCase()
        .replace(/^\[|\]$/g, '')
        .replace(/^::ffff:/, '');
}

/**
 * True if the Docker API host is the loopback interface of the machine ioBroker runs on.
 * A missing host means auto-detection of the local Docker socket/port. Any other address (also
 * ioBroker's own LAN address) counts as remote; keep in sync with `isRemoteDockerHost` in BaseConfig.jsx.
 *
 * @param {string | undefined} host - host of the Docker API
 */
function isLocalHost(host) {
    const h = normalizeHost(host);
    return !h || h === 'localhost' || h === '::1' || h === '0.0.0.0' || h === '::' || /^127\./.test(h);
}

/**
 * True if the endpoint ("host:port") points to the local machine.
 *
 * @param {string | undefined} endpoint - gRPC endpoint
 */
function isLoopbackEndpoint(endpoint) {
    const e = String(endpoint || '').trim();
    const m = /^(\[[^\]]+\]|[^:]*)(?::\d+)?$/.exec(e);
    const h = normalizeHost(m ? m[1] : e);
    return h === 'localhost' || h === '::1' || /^127\./.test(h);
}

/**
 * True if the value is a dotted-quad IPv4 address (each octet 0-255). Hostnames and IPv6 are rejected.
 *
 * @param {string} value - candidate bind address
 */
function isValidIPv4(value) {
    const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(String(value));
    return !!m && m.slice(1).every(o => Number(o) <= 255);
}
/**
 * Decide where the managed gRPC sidecar is reachable from ioBroker and how it must bind.
 * Local Docker: always the loopback default, a stored non-loopback bind is reported in `resetBind`.
 * Remote Docker: the explicitly configured endpoint and bind address.
 *
 * @param {{ grpcEndpoint?: string, dockerGrpcBind?: string }} config - native adapter config
 * @param {{ host?: string } | undefined} dockerApi - parsed Docker API connection
 * @returns {{ remote: boolean, grpcEndpoint: string, bind: string, resetBind?: boolean, error?: string, warnings: string[] }} resolved target
 */
function resolveManagedTarget(config, dockerApi) {
    const remote = !!(dockerApi && dockerApi.host) && !isLocalHost(dockerApi.host);
    const configuredBind = String(config.dockerGrpcBind || '').trim();
    const warnings = [];
    if (!remote) {
        const resetBind = !!configuredBind && configuredBind !== LOCAL_GRPC_BIND;
        return { remote, grpcEndpoint: LOCAL_GRPC_ENDPOINT, bind: LOCAL_GRPC_BIND, resetBind, warnings };
    }
    const bind = configuredBind || LOCAL_GRPC_BIND;
    if (!isValidIPv4(bind)) {
        return {
            remote,
            grpcEndpoint: String(config.grpcEndpoint || '').trim(),
            bind,
            warnings,
            error: `Invalid gRPC bind address "${bind}": only IPv4 addresses (e.g. 0.0.0.0 or 192.168.1.20) are supported`,
        };
    }
    const endpoint = String(config.grpcEndpoint || '').trim();
    if (!endpoint || isLoopbackEndpoint(endpoint)) {
        return {
            remote,
            grpcEndpoint: endpoint,
            bind,
            warnings,
            error:
                `Docker host "${dockerApi.host}" is remote: set the gRPC endpoint to an address of that host ` +
                'reachable from ioBroker (e.g. 192.168.1.20:50051) and the sidecar bind address accordingly',
        };
    }
    if (isLoopbackEndpoint(bind)) {
        warnings.push(
            `The sidecar on remote Docker host "${dockerApi.host}" binds to ${bind} and is not reachable from ioBroker; ` +
                'set the gRPC bind address to 0.0.0.0 or an interface address of that host',
        );
    }
    const port = /:(\d+)$/.exec(endpoint);
    if (!port || port[1] !== LOCAL_GRPC_ENDPOINT.split(':')[1]) {
        warnings.push(
            `The managed sidecar listens on port ${LOCAL_GRPC_ENDPOINT.split(':')[1]}; gRPC endpoint "${endpoint}" uses a different port`,
        );
    }
    return { remote, grpcEndpoint: endpoint, bind, warnings };
}

module.exports = { resolveManagedTarget, isValidIPv4, isLocalHost, isLoopbackEndpoint, LOCAL_GRPC_ENDPOINT };
