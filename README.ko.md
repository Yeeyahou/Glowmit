# Glowmit

[English](README.md) · **한국어**

Glowmit은 공개 GitHub 저장소의 커밋 이력을 빛줄기로 재생합니다. 기능 브랜치가 어디서 갈라지고 어떤 커밋에서 다시 합쳐졌는지 따라가 보세요. 궁금한 지점에서 멈추면 GitHub 원본도 열어볼 수 있습니다.

![다크 테마 데모에서 흰색 메인 경로를 벗어난 금빛과 초록빛 경로가 서로 다른 시점에 다시 합쳐지는 모습](docs/images/replay.webp)

*내장 데모의 커밋 24개 중 두 브랜치가 차례로 `main`에 병합되는 구간입니다.*

## 로컬 실행

Node.js 22 이상과 Git을 설치한 뒤 터미널에서 실행합니다.

```sh
git clone https://github.com/Yeeyahou/Glowmit.git
cd Glowmit
npm start
```

[Glowmit 열기](http://127.0.0.1:4173/)에서 공개 저장소를 입력하세요. GitHub에서 이력을 가져오기 전에 재생부터 체험하려면 [로컬 데모](http://127.0.0.1:4173/?demo=1)를 열고 **Start replay**를 누르세요.

## 저장소 입력부터 리플레이까지

| 저장소 주소 입력 | 재생 범위 선택 |
| --- | --- |
| ![다크 테마 첫 화면의 입력창에 Glowmit 저장소 주소를 넣은 모습](docs/images/home.png) | ![라이트 테마의 데모에서 커밋 11개와 이벤트 5개가 포함된 구간을 선택한 모습](docs/images/range.png) |
| 공개 GitHub 저장소 주소를 붙여넣고 **Enter**를 누르세요. Glowmit이 각 커밋과 부모 커밋의 관계를 읽어 경로를 그립니다. | 양쪽 손잡이로 구간을 좁히세요. 막대 높이로 커밋이 몰린 구간을 찾고, 양 끝에 표시된 날짜와 메시지로 범위를 확인할 수 있습니다. **Full history**를 누르면 전체 범위로 돌아갑니다. |

### 병합 장면 읽기

타임라인을 끌어 분기점으로 돌아가거나 **Event details**를 열어 병합 장면에서 멈춰 보세요. 아래 데모에서 두 경로가 만난 커밋은 `972221f0`이고 기록 시각은 16시 12분(KST)입니다. 같은 변경을 담은 PR `#8`의 병합은 1분 뒤에 기록됐습니다. 실제 저장소에서는 상세 패널에서 확인된 커밋이나 PR의 GitHub 원본을 열 수 있습니다.

![라이트 테마에서 light-trails 병합 장면을 멈춘 화면. 상세 패널에 PR 8번의 병합 기록과 병합 커밋 972221f0가 각각 표시된다.](docs/images/details.png)

**Commit ranking**을 열면 선택 구간의 시작부터 현재 재생 위치까지 작성자별 커밋 수를 볼 수 있습니다. 재생 속도를 바꾸거나 분기점을 확대할 수 있고, 테마를 전환해도 보던 위치가 유지됩니다.

## 이력 범위와 제한

저장소의 브랜치와 태그에서 도달할 수 있는 커밋을 읽습니다. 최대 100,000개까지 지원하며, 요청 크기와 처리 시간에도 제한이 있습니다. PR, 브랜치 활동, 작성자 프로필은 GitHub에 남은 공개 기록과 API 요청 한도에 따라 달라집니다. 더 많은 API 요청이 필요하면 서버 환경 변수 `GITHUB_TOKEN`을 설정할 수 있습니다.

<details>
<summary>개발 및 AWS 배포</summary>

로컬 서버의 기본 주소는 `127.0.0.1:4173`이며 `HOST`와 `PORT`로 변경할 수 있습니다. 앱 검증은 `npm run check`로 실행합니다.

과제용 CloudFormation 템플릿은 서울 리전에 전용 VPC(`10.10.0.0/16`), 퍼블릭 서브넷(`10.10.1.0/24`), 인터넷 게이트웨이, `t4g.small` EC2 인스턴스와 고정 공인 IPv4 주소를 만듭니다. Nginx는 80번 포트로 들어온 HTTP 요청을 Node.js 서버로 전달하고 커밋 이력 응답을 스트리밍합니다. [CloudFormation 템플릿](infra/ec2.yaml)

AWS CLI v2의 `personal` 프로필로 로그인하고, 아래의 `PERSONAL_ACCOUNT_ID`를 본인의 12자리 AWS 계정 ID로 바꿔 실행합니다.

```sh
aws sts get-caller-identity --profile personal --region ap-northeast-2
bash scripts/deploy-ec2.sh PERSONAL_ACCOUNT_ID
```

스크립트는 계정 ID와 앱을 확인하고 비공개 S3 버킷에 배포 파일을 올립니다. Systems Manager로 EC2에서 체크섬을 확인하고 설치한 뒤, 앱 응답을 확인하면 앱과 데모 주소를 출력합니다. 이후 같은 명령으로 새 버전을 배포할 수 있습니다.

EC2, EBS, 공인 IPv4 사용에는 요금이 발생할 수 있습니다. 배포 리소스를 정리하려면 `ReleaseBucketName` 출력에 표시된 버킷을 먼저 비우고 `glowmit-course` CloudFormation 스택을 삭제하세요.

</details>

[화면·연출·데이터 구현 명세](docs/IMPLEMENTATION_SPEC.md) · [저장소 작업 지침](AGENTS.md)
