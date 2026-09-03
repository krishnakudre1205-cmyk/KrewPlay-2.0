export class ClockSync {
  private clockOffsetMs: number = 0;
  private rttMs: number = 0;
  private samples: Array<{ offset: number; rtt: number }> = [];

  public handlePong(clientSendTime: number, serverTime: number, clientReceiveTime: number): void {
    const rtt = clientReceiveTime - clientSendTime;
    const offset = serverTime - (clientSendTime + rtt / 2);

    this.samples.push({ offset, rtt });
    if (this.samples.length > 5) {
      this.samples.shift();
    }

    // Select sample with lowest RTT (most accurate path)
    const bestSample = this.samples.reduce((best, curr) => (curr.rtt < best.rtt ? curr : best), this.samples[0]);
    this.rttMs = bestSample.rtt;
    this.clockOffsetMs = bestSample.offset;
  }

  public getServerTime(): number {
    return Date.now() + this.clockOffsetMs;
  }

  public getClockOffset(): number {
    return this.clockOffsetMs;
  }

  public getRtt(): number {
    return this.rttMs;
  }
}
