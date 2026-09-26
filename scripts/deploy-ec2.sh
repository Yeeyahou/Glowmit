#!/usr/bin/env bash
set -euo pipefail

if [[ ! ${1:-} =~ ^[0-9]{12}$ ]]; then
  printf 'Usage: bash scripts/deploy-ec2.sh PERSONAL_ACCOUNT_ID\n' >&2
  exit 2
fi
expected_account=$1
region=ap-northeast-2
stack=glowmit-course
export AWS_PAGER=''
export AWS_RETRY_MODE=standard
export AWS_MAX_ATTEMPTS=3
aws_personal() {
  aws --profile personal --region "$region" "$@"
}

cd "$(dirname "${BASH_SOURCE[0]}")/.."
account=$(aws_personal sts get-caller-identity --query Account --output text)
if [[ "$account" != "$expected_account" ]]; then
  printf 'The personal profile resolved to AWS account %s. Expected %s.\n' "$account" "$expected_account" >&2
  exit 1
fi

npm run check
scratch=$(mktemp -d "${TMPDIR:-/tmp}/glowmit-release.XXXXXX")
trap 'rm -rf "$scratch"' EXIT
archive="$scratch/app.tar.gz"
COPYFILE_DISABLE=1 tar --no-xattrs -czf "$archive" --exclude='.DS_Store' package.json server.mjs server public
checksum=$(shasum -a 256 "$archive" | cut -d ' ' -f 1)

aws_personal cloudformation validate-template --template-body file://infra/ec2.yaml \
  --query Description --output text
aws_personal cloudformation deploy --stack-name "$stack" --template-file infra/ec2.yaml \
  --capabilities CAPABILITY_IAM --no-fail-on-empty-changeset --tags Project=Glowmit Purpose=CourseDemo

output() {
  aws_personal cloudformation describe-stacks --stack-name "$stack" \
    --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue | [0]" --output text
}
instance=$(output InstanceId)
bucket=$(output ReleaseBucketName)
url=$(output PublicUrl)
if [[ ! "$instance" =~ ^i-[0-9a-f]+$ || ! "$bucket" =~ ^[a-z0-9-]+$ || ! "$url" =~ ^http://[0-9.]+$ ]]; then
  printf 'The deployment stack is missing expected outputs.\n' >&2
  exit 1
fi
source_uri="s3://$bucket/releases/$checksum.tar.gz"
aws_personal s3 cp "$archive" "$source_uri" --only-show-errors

for attempt in {1..24}; do
  status=$(aws_personal ssm describe-instance-information \
    --filters "Key=InstanceIds,Values=$instance" --query 'InstanceInformationList[0].PingStatus' --output text)
  [[ "$status" != Online ]] || break
  sleep 5
done
if [[ "$status" != Online ]]; then
  printf 'Systems Manager did not register EC2 instance %s.\n' "$instance" >&2
  exit 1
fi

node --input-type=module - "$source_uri" "$checksum" >"$scratch/parameters.json" <<'JS'
import { readFileSync } from 'node:fs';

const [uri, checksum] = process.argv.slice(2);
const installer = readFileSync('infra/install-release.sh', 'utf8');
const commands = installer.replace('#!/bin/sh\n', `#!/bin/sh\nset -- '${uri}' '${checksum}'\n`);
console.log(JSON.stringify({ commands: [commands], executionTimeout: ['180'] }));
JS

command_id=$(aws_personal ssm send-command --document-name AWS-RunShellScript --instance-ids "$instance" \
  --comment 'Install Glowmit release' --parameters "file://$scratch/parameters.json" \
  --query Command.CommandId --output text)
if ! aws_personal ssm wait command-executed --command-id "$command_id" --instance-id "$instance"; then
  aws_personal ssm get-command-invocation --command-id "$command_id" --instance-id "$instance" \
    --query '{Status:Status,Output:StandardOutputContent,Error:StandardErrorContent}'
  exit 1
fi

curl -fsS --retry 5 --retry-delay 2 --retry-all-errors --max-time 10 "$url/" -o "$scratch/public.html"
grep -q '<title>Glowmit</title>' "$scratch/public.html"
printf 'Glowmit is available at %s/\nDemo: %s/?demo=1\n' "$url" "$url"
