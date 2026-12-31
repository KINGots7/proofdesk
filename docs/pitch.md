# ProofDesk: pitch

Web3 campaigns pay or reward contributors for posting about a project, and ask for a screenshot as proof. Reviewing
those screenshots by hand is slow, and copied or stolen proofs (someone else's screenshot, re-cropped or re-compressed)
are easy to miss in a long queue.

ProofDesk collects the proofs through a campaign link (contributors need no account), stores them privately, and
compares every new screenshot with every earlier one in the campaign. A likely copy is shown side by side with the
earlier proof, the matching areas circled and the differing areas boxed, so the reviewer decides with the evidence in
front of them. Contributors never see flags; they see "Pending" until a reviewer decides. The duplicate check runs in
the reviewer's browser (OpenCV in WebAssembly plus perceptual hashes); there is no AI in the decision.

**Where it works best.** ProofDesk is strongest when each person submits their own post: a copy of someone else's
proof then stands out clearly. Campaigns where everyone screenshots one post (for example "like and repost our
announcement") need more manual review, because honest screenshots of the same post look alike; those pairs are
marked "Needs a look" rather than "Likely copy".

Built on AWS Amplify Gen 3 (managed Postgres with row level security, email sign-in, a private S3 bucket), region
eu-north-1. Try the demo without signing up; creating a campaign needs a free reviewer account.
