# Glowmit

**English** · [한국어](README.ko.md)

Glowmit turns the commit history of a public GitHub repository into moving trails of light. Follow a feature branch as it splits from the main line, watch the paths meet at a merge, and pause to open the change on GitHub.

![In the Glowmit demo, gold and green trails split from the white main line and rejoin it at two separate merges.](docs/images/replay.webp)

*The built-in demo follows 24 commits. This excerpt shows two branches merging back into `main`.*

## Run locally

With Node.js 22 or later and Git installed, run these commands in a terminal.

```sh
git clone https://github.com/Yeeyahou/Glowmit.git
cd Glowmit
npm start
```

[Open Glowmit](http://127.0.0.1:4173/) to explore a public repository. To try the replay without fetching anything from GitHub, [open the local demo](http://127.0.0.1:4173/?demo=1) and choose **Start replay**.

## From repository to replay

| Paste a repository link | Choose a replay range |
| --- | --- |
| ![The dark home screen with the Glowmit repository URL in the input field.](docs/images/home.png) | ![The light range picker with part of the demo selected, covering 11 commits and 5 events.](docs/images/range.png) |
| Paste a public GitHub URL and press **Enter**. Glowmit reads the commits and their parents to reconstruct the paths. | Drag either handle to narrow the replay. The bars show commit activity, and the dates and messages identify the endpoints. Choose **Full history** to reset. |

### Read a merge

Drag the timeline to revisit a branch point, or open **Event details** to pause on a merge. In the demo below, `972221f0` joined the two paths at 16:12 KST. Pull request `#8` was marked as merged a minute later. On a public repository, the detail panel links to the original GitHub records when available.

![Light-theme replay paused at the merge of light-trails, with separate entries for pull request 8 and merge commit 972221f0.](docs/images/details.png)

Use **Commit ranking** to see who has contributed up to the current point in your selected range. You can also change the playback speed, zoom in on a split, or switch themes while keeping your place.

## History and limits

Glowmit reads the history reachable from the repository’s branches and tags. It accepts up to 100,000 commits, subject to request size and time limits. Pull requests, branch activity, and author profiles depend on GitHub’s public records and API rate limits. An optional server-side `GITHUB_TOKEN` increases the available API quota.

<details>
<summary>Development and AWS deployment</summary>

The local server binds to `127.0.0.1:4173`. Set `HOST` and `PORT` to change it. Run `npm run check` to verify the app.

For the course deployment, the CloudFormation template provisions a dedicated VPC (`10.10.0.0/16`), a public subnet (`10.10.1.0/24`), an internet gateway, a `t4g.small` EC2 instance, and a static public IPv4 address in Seoul. Nginx proxies HTTP traffic on port 80 to Node.js and preserves the history stream. [CloudFormation template](infra/ec2.yaml)

Sign in to AWS CLI v2 with the `personal` profile. Replace `PERSONAL_ACCOUNT_ID` with your 12-digit AWS account ID.

```sh
aws sts get-caller-identity --profile personal --region ap-northeast-2
bash scripts/deploy-ec2.sh PERSONAL_ACCOUNT_ID
```

The script verifies the account ID, checks the app, uploads the release to a private S3 bucket, and uses Systems Manager to verify the checksum, install the release, and check the app response on EC2. It prints the app and demo URLs. Run it again to deploy an update.

EC2, EBS, and the public IPv4 address can incur charges. To remove the deployment, empty the bucket named in the `ReleaseBucketName` output, then delete the `glowmit-course` CloudFormation stack.

</details>

[Implementation specification (Korean)](docs/IMPLEMENTATION_SPEC.md) · [Repository guidelines (Korean)](AGENTS.md)
