import { randomUUID } from 'node:crypto';

export const newStepId = () => randomUUID().slice(0, 8);
