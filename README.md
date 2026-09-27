# Glowmit

Replay a public GitHub repository’s history from its first commit to its latest, and watch branches split and merge as glowing paths.

## 로컬 실행

Node.js 22 이상과 Git이 필요합니다. 이 폴더에서 실행합니다.

```sh
npm start
```

- [Glowmit 열기](http://127.0.0.1:4173/)에서 공개 GitHub 레포 링크를 붙여넣습니다.
- [발표용 데모](http://127.0.0.1:4173/?demo=1)는 이력 수집 없이 바로 재생할 수 있습니다.
- `npm run check`로 문법, 주소 처리, 커밋 그래프와 시간 탐색을 확인합니다.

서버는 GitHub에서 커밋을 부분 복제하고 기본 브랜치·브랜치·태그에서 도달할 수 있는 커밋 이력을 읽습니다. 이 프로세스는 100,000개까지 지원하며 요청에 최대 크기와 시간이 적용됩니다. GitHub 활동, PR, 프로필 사진의 표시 범위는 API에 남은 공개 기록과 요청 한도에 따릅니다. 필요하면 서버 환경 변수 `GITHUB_TOKEN`을 설정해 활동과 PR의 조회 여유를 늘릴 수 있습니다.

기본 서버 주소는 루프백입니다. 실행하는 환경에 맞게 `HOST`와 `PORT`를 설정할 수 있습니다.

## 과제용 AWS 배포

[CloudFormation 템플릿](infra/ec2.yaml)은 서울 리전에 전용 VPC(`10.10.0.0/16`), 퍼블릭 서브넷(`10.10.1.0/24`), 인터넷 게이트웨이, EC2(`t4g.small`)와 고정 공인 IPv4를 만든다. Nginx는 80번 포트에서 Node 서버로 요청을 전달하고 이력 API의 NDJSON 스트리밍을 유지한다. 관리와 앱 갱신에는 AWS Systems Manager를 사용한다.

AWS CLI v2의 `personal` 프로필로 로그인한 상태에서 개인 계정 ID를 인자로 전달한다. 스크립트는 STS가 반환한 계정 ID가 일치할 때만 진행한다. Node.js 22 이상과 AWS CLI가 필요하다.

```sh
aws sts get-caller-identity --profile personal --region ap-northeast-2
bash scripts/deploy-ec2.sh PERSONAL_ACCOUNT_ID
```

스크립트는 현재 로컬 앱을 검사하고, 비공개 S3 버킷에 배포 패키지를 올린 뒤 EC2에서 체크섬과 응답을 확인한다. 앱을 수정한 뒤 같은 명령을 실행하면 새 버전을 배포한다. 배포가 끝나면 실제 저장소 입력 주소와 `?demo=1` 발표용 데모 주소를 출력한다.

EC2, EBS, 고정 공인 IPv4는 사용 중 요금이 발생할 수 있다. 발표 후 모든 배포 리소스를 정리하려면 CloudFormation의 `glowmit-course` 출력에 있는 `ReleaseBucketName` 버킷을 비운 다음 스택을 삭제한다.

## 구현 문서

- [화면·연출·데이터 구현 명세](docs/IMPLEMENTATION_SPEC.md)
- [Codex 작업 지침](AGENTS.md)
