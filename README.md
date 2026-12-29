<img src="assets/icon.svg" width="56" height="56" alt="">

# Blood Pool

**A proposed general-purpose runtime for background jobs.** Run work within a resource budget, preserve progress across interruptions and tell the operator when a retry is safe.

[Design proposal](docs/design.md) · [Evaluation plan](docs/evaluation.md) · [Roadmap](ROADMAP.md) · [26 research reports](docs/research/README.md)

> **Research and design.** There is no installable runtime yet. The first [milestone](https://github.com/entrptaher/blood-pool/milestone/1) asks which users would switch, what guarantees they need and how much existing software can provide.

## The job that should be easy to recover

A customer asks for a monthly export. A worker writes the file, sends a webhook and loses its connection before recording the reply. The replacement worker finds a valid file. Should it send the webhook again?

The design should make three facts visible. The file is complete. The first delivery was attempted. Acceptance by the customer is still unknown. If the receiver can confirm that delivery or safely deduplicate a retry, continue. Otherwise, preserve the evidence and ask for a decision.

## Who we are designing for

| Team | Work they already run | The question to answer |
| --- | --- | --- |
| Backend developers | Email, webhooks, recurring jobs | What happens when an acknowledgement is lost? |
| Data and media teams | Imports, document processing, transcoding | Can a large task resume without starving smaller ones? |
| AI and automation developers | Tool calls, approvals, browser sessions | Which results and costs survive a restart? |
| Platform operators | Customer-supplied jobs | Which resource and access limits are actually enforced? |

A browser is one optional workload. A team processing CSV files should have no browser dependency. The language, public interface, storage engine and isolation mechanisms remain open decisions.

## Start here

1. Read the [execution model](docs/design.md) for the proposed guarantees and failure cases.
2. See [how to evaluate them](docs/evaluation.md) across different kinds of work.
3. Follow the [tracking issue](https://github.com/entrptaher/blood-pool/issues/1) for decisions and open questions.

The [research archive](docs/research/README.md) preserves the earlier focus on browsers and price monitoring. It includes useful stress cases, source reviews and corrections to earlier findings. The current scope lives here and in the design proposal.
