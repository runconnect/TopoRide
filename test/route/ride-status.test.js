import { RideStatus, deriveRideStatus } from '../../src/route/ride-status.js';

const d = deriveRideStatus;

describe('deriveRideStatus', () => {
    test('no route -> idle', () => {
        expect(d({hasRoute: false, courseDone: false, watchStatus: 'stopped', trainerConnected: false}).key)
            .toBe(RideStatus.Idle);
    });

    test('route loaded, not riding -> ready', () => {
        expect(d({hasRoute: true, courseDone: false, watchStatus: 'stopped', trainerConnected: false}).key)
            .toBe(RideStatus.Ready);
        // ready even before a trainer is connected (ride not started yet)
        expect(d({hasRoute: true, courseDone: false, watchStatus: 'stopped', trainerConnected: true}).key)
            .toBe(RideStatus.Ready);
    });

    test('riding with a trainer -> riding', () => {
        expect(d({hasRoute: true, courseDone: false, watchStatus: 'started', trainerConnected: true}).key)
            .toBe(RideStatus.Riding);
        expect(d({hasRoute: true, courseDone: false, watchStatus: 'paused', trainerConnected: true}).key)
            .toBe(RideStatus.Riding);
    });

    test('active ride but trainer NOT connected -> trainer-disconnected', () => {
        const s = d({hasRoute: true, courseDone: false, watchStatus: 'started', trainerConnected: false});
        expect(s.key).toBe(RideStatus.TrainerDisconnected);
        expect(s.message).toMatch(/disconnect|unreachable/i);
    });

    test('course done -> finished (takes precedence)', () => {
        expect(d({hasRoute: true, courseDone: true, watchStatus: 'started', trainerConnected: false}).key)
            .toBe(RideStatus.Finished);
        expect(d({hasRoute: true, courseDone: true, watchStatus: 'stopped', trainerConnected: true}).key)
            .toBe(RideStatus.Finished);
    });

    test('finished message mentions neutral slope', () => {
        const s = d({hasRoute: true, courseDone: true, watchStatus: 'stopped', trainerConnected: true});
        expect(s.message).toMatch(/neutral/i);
    });
});
