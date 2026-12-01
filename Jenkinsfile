@Library([
	'zas-pipelinelibrary',
	'jweb-pipeline-helpers@v1'
]) _

def imageTag = null
def registryEnv = null
def version = null
def dockerfilePath = 'Dockerfile'
def dockerImageName = 'zas/copilot/frontend'

pipeline {
	agent { label 'Docker' }

	environment {
		GIT_BRANCH = "${env.BRANCH_NAME}"
		NPM_TOKEN = credentials('npm-token')
		NODE_JS_VERSION = 'node-24'
	}

	options {
		buildDiscarder(logRotator(numToKeepStr: '5'))
		skipStagesAfterUnstable()
		timeout(time: 1, unit: 'HOURS')
		disableConcurrentBuilds()
	}

	tools {
		nodejs NODE_JS_VERSION
	}

	stages {
		stage('Init build context') {
			steps {
				script {
					imageTag = workflowJW.imageHelper().getImageTag()
					registryEnv = workflowJW.imageHelper().getRegistryEnv()
					version = workflowJW.version()
				}
			}
		}

		stage('Npm install') {
			steps {
				nodejs(nodeJSInstallationName: NODE_JS_VERSION, configId: 'zas-npmrc') {
					sh 'npm ci'
				}
			}
		}

		stage('Lint') {
			steps {
				sh 'npm run lint'
			}
		}

		stage('Unit tests') {
			steps {
				sh 'npm test'
			}
			post {
				always {
					archiveArtifacts artifacts: 'coverage/**', allowEmptyArchive: true
				}
			}
		}

		// Tests e2e (Playwright) non lancés : l'agent n'a pas de navigateur et leur téléchargement est bloqué.

		stage('Build application') {
			when {
				expression { workflowJW.shouldBuild() }
			}
			steps {
				sh 'npm run build:prod'
			}
		}

		stage('Archive and upload to Nexus') {
			when {
				expression { workflowJW.shouldBuildImage() }
			}
			steps {
				script {
					def repository = version.contains('SNAPSHOT') ? 'maven-snapshots' : 'maven-releases'
					def artifactName = "copilot-frontend-${version}.tar.gz"
					sh "tar -czf ${artifactName} -C dist/zas-eak-copilot-frontend/browser ."

					withCredentials([usernamePassword(credentialsId: 'user-nexus', usernameVariable: 'MAVEN_REPOSITORY_USERNAME', passwordVariable: 'MAVEN_REPOSITORY_PASSWORD')]) {
						sh """
							curl -f -u \$MAVEN_REPOSITORY_USERNAME:\$MAVEN_REPOSITORY_PASSWORD \\
								--upload-file ${artifactName} \\
								https://nexus.zas.admin.ch/repository/${repository}/ch/admin/zas/copilot/copilot-frontend/${version}/${artifactName}
						"""
					}
				}
			}
		}

		stage('Construct docker image') {
			when {
				expression { workflowJW.shouldBuildImage() }
			}
			steps {
				script {
					withDockerRegistry(url: "https://${env[registryEnv]}", credentialsId: 'user-nexus') {
						def image = docker.build("${env[registryEnv]}/${dockerImageName}:${imageTag}", "-f ${dockerfilePath} .")
						image.push()
					}
				}
			}
		}

		stage('Trigger DEV promotion') {
			when {
				expression { workflowJW.shouldPromoteToDev() }
			}
			steps {
				triggerAppPromotion("copilot-ocp-promote", ["frontend.image.version"], "${imageTag}")
			}
		}
	}
}