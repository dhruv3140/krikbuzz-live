import { describe, expect, it } from 'vitest';
import {
  applyBall,
  ballInOverOf,
  bucketOf,
  inningsComplete,
  isGrounded,
  isLegalDelivery,
  numbersIn,
  openOver,
  overOf,
  oversString,
  pointsFor,
  resultLine,
  runRate,
} from '../src/domain.js';

describe('scorecard maths', () => {
  it('counts legal balls only', () => {
    expect(isLegalDelivery(null)).toBe(true);
    expect(isLegalDelivery('bye')).toBe(true);
    expect(isLegalDelivery('legbye')).toBe(true);
    expect(isLegalDelivery('wide')).toBe(false);
    expect(isLegalDelivery('noball')).toBe(false);
  });

  it('formats overs the way cricket does', () => {
    expect(oversString(0)).toBe('0.0');
    expect(oversString(5)).toBe('0.5');
    expect(oversString(6)).toBe('1.0');
    expect(oversString(17)).toBe('2.5');
  });

  it('computes run rate', () => {
    expect(runRate(0, 0)).toBe(0);
    expect(runRate(60, 30)).toBe(12);
    expect(runRate(45, 17)).toBe(15.88);
  });

  it('applies a ball to the score', () => {
    const start = { runs: 10, wickets: 1, legalBalls: 6, innings: 1, inningsOf: 1, overNo: 2, ballInOver: 1 };
    const afterFour = applyBall(start, { batRuns: 4, extras: 0, extraType: null, isWicket: false });
    expect(afterFour).toMatchObject({ runs: 14, wickets: 1, legalBalls: 7 });

    const afterWide = applyBall(afterFour, { batRuns: 0, extras: 1, extraType: 'wide', isWicket: false });
    expect(afterWide).toMatchObject({ runs: 15, wickets: 1, legalBalls: 7 });

    const afterWicket = applyBall(afterWide, { batRuns: 0, extras: 0, extraType: null, isWicket: true });
    expect(afterWicket).toMatchObject({ runs: 15, wickets: 2, legalBalls: 8 });
  });

  it('maps over and ball numbers', () => {
    expect(overOf(0)).toBe(1);
    expect(overOf(5)).toBe(1);
    expect(overOf(6)).toBe(2);
    expect(ballInOverOf(0)).toBe(1);
    expect(ballInOverOf(5)).toBe(6);
    expect(ballInOverOf(6)).toBe(1);
  });

  it('knows when an innings is over', () => {
    expect(inningsComplete(10, 12, 5)).toBe(true);
    expect(inningsComplete(3, 30, 5)).toBe(true);
    expect(inningsComplete(3, 29, 5)).toBe(false);
  });
});

describe('prediction buckets', () => {
  it('buckets over runs', () => {
    expect(bucketOf(0)).toBe('0-5');
    expect(bucketOf(5)).toBe('0-5');
    expect(bucketOf(6)).toBe('6-10');
    expect(bucketOf(10)).toBe('6-10');
    expect(bucketOf(11)).toBe('11+');
  });

  it('scores 10 exact, 3 adjacent, 0 far', () => {
    expect(pointsFor('6-10', '6-10')).toBe(10);
    expect(pointsFor('0-5', '6-10')).toBe(3);
    expect(pointsFor('11+', '6-10')).toBe(3);
    expect(pointsFor('0-5', '11+')).toBe(0);
  });

  it('opens the next over while one is in progress', () => {
    expect(openOver(0, 5)).toBe(1);
    expect(openOver(3, 5)).toBe(2);
    expect(openOver(6, 5)).toBe(2);
    expect(openOver(24, 5)).toBe(5);
    expect(openOver(29, 5)).toBeNull();
    expect(openOver(30, 5)).toBeNull();
  });
});

describe('AI grounding guard', () => {
  it('extracts numbers', () => {
    expect(numbersIn('45/2 after 3.4 overs')).toEqual([45, 2, 3.4]);
  });

  it('accepts answers built from the facts', () => {
    const facts = 'SCORE: 45/2 after 3.4 overs. Run rate 12.5. Top scorer R. Sharma 23 runs.';
    expect(isGrounded('R. Sharma has 23 runs, India are 45/2.', facts)).toBe(true);
  });

  it('rejects invented numbers', () => {
    const facts = 'SCORE: 45/2 after 3.4 overs. Top scorer R. Sharma 23 runs.';
    expect(isGrounded('R. Sharma has 87 runs at a strike rate of 150.', facts)).toBe(false);
  });
});

describe('result line', () => {
  it('describes a chase', () => {
    expect(resultLine('India', 'Australia', { battingTeam: 'India', runs: 60 }, { battingTeam: 'Australia', runs: 61, wickets: 4 })).toBe('Australia won by 6 wickets');
    expect(resultLine('India', 'Australia', { battingTeam: 'India', runs: 60 }, { battingTeam: 'Australia', runs: 50, wickets: 9 })).toBe('India won by 10 runs');
    expect(resultLine('India', 'Australia', { battingTeam: 'India', runs: 60 }, { battingTeam: 'Australia', runs: 60, wickets: 9 })).toBe('Match tied');
  });
});
